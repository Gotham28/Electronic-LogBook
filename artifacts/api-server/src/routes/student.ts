import {departmentCompletion} from "../lib/department-completion.js";
import { departmentPolicy } from "../lib/completion-policy.js";
import express, { Router, type IRouter, type Request } from "express";
import { getFileStorage, newCaseLogPhotoKey, newCertificateFileKey, newConferenceFileKey } from "../lib/file-storage.js";
import crypto from "crypto";
import { 
  db, studentsTable, caseLogsTable, procedureLogsTable, 
  academicLogsTable, usersTable, collegesTable, departmentsTable, departmentConfigsTable,
  postingsTable, leaveRecordsTable, appraisalsTable, researchTable, assessmentsTable, procedureTypesTable, departmentCatalogTable, certificationsTable, conferencesTable, awardsTable, clinicalWorkLogsTable, attendanceLogsTable, attendanceMonthlySignoffsTable, postingProcedureTargetsTable, auditTable
} from "@workspace/db";
import { eq, and, or, desc, count, sql, isNull, aliasedTable, inArray } from "drizzle-orm";
import { splitLeaveDaysByYear } from "../lib/leave.js";
import { requireAuth, requireRole, requireDepartment } from "../middlewares/auth.js";
import { studentAccess } from "../middlewares/student-access.js";
import { rejectExpiredResidentWrite, requireResidentWriteAccess } from "../middlewares/subscription-expiry.js";
import { z } from "zod";
import { dateOrRangeSchema, dateSchema, idSchema, nameSchema, validate } from "../lib/validation.js";
import { resolveConfigDepartmentId } from "../lib/department-config-source.js";
import { getDepartmentFeatures } from "../lib/department-features.js";
import {
  PROCEDURE_SETTINGS,
  PROCEDURE_ROLE_CODES,
  procedureFieldIdSchema,
  isBuiltInProcedureField,
  normalizeCustomProcedureFieldValues,
  normalizeLogCustomFieldValues,
  isPsychiatryShortCase,
  redactPsychiatryShortCaseId,
  psychiatryShortCaseSchema,
  psychiatryShortCaseValues,
  SHORT_CASE_CATEGORY,
  resolveProcedureFieldDefinitions,
  validateDynamicProcedureLogFields,
  validateLogCustomFieldValues,
  validateProcedureLogFields,
  voiceLogTypeSchema,
  type VoiceLogType,
} from "@workspace/api-zod";
import { detectAudioFileType, VOICE_LOG_MAX_BYTES, VOICE_LOG_MIN_BYTES } from "../lib/voice-log/audio.js";
import { checkVoiceLogLimit, VoiceLogError } from "../lib/voice-log/rate-limit.js";
import { loadVoiceLogDepartmentContext } from "../lib/voice-log/context.js";
import { extractVoiceLog } from "../lib/voice-log/provider.js";
import { clinicalWorkTarget } from "../lib/clinical-work-progress.js";
import { validateAcademicRecord, readAcademicRecord, writeAcademicRecord, academicSectionForRecord } from "@workspace/api-zod";
import { getAcademicLogbook } from "../lib/academic-logbook.js";
import { noUnitChiefMessage, resolveUnitChief } from "../lib/psychiatry-unit-chiefs.js";
import postingAttachmentsRouter from "./posting-attachments.js";
import { notifyReviewQueue } from "../lib/push.js";

const router: IRouter = Router();
router.use(requireAuth, requireRole(["student", "professor", "hod"]), requireDepartment);

router.get("/requirements", async (req, res) => {
  const departmentId = req.user!.departmentId!;
  const configSourceId = await resolveConfigDepartmentId(departmentId);
  const [procedureRequirements, academicRequirements] = await Promise.all([
    db.select().from(procedureTypesTable).where(eq(procedureTypesTable.departmentId, configSourceId)),
    db.select().from(departmentCatalogTable).where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "academic"))),
  ]);
  res.json({ procedureRequirements, academicRequirements });
});
router.use("/:studentId", studentAccess);
router.use("/:studentId/postings/:postingId/attachments", postingAttachmentsRouter);

// Helper for validating supervisor
async function validateSupervisor(supervisorId: number, departmentId: number) {
  if (!Number.isSafeInteger(supervisorId) || supervisorId <= 0) return false;
  const supervisorMatch = await db.select().from(usersTable).where(and(eq(usersTable.id, supervisorId),
    eq(usersTable.departmentId, departmentId), eq(usersTable.status, "approved"))).limit(1);
  return supervisorMatch.length > 0 && ["professor", "hod"].includes(supervisorMatch[0].role);
}

// ---------------------------------------------------------
// NEW REAL DATABASE ROUTES
// ---------------------------------------------------------

router.get("/:studentId/dashboard", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (isNaN(studentId)) {
      res.status(400).json({ message: "Invalid studentId" });
      return;
    }

    const studentMatch = await db.select({
      id: studentsTable.id,
      userId: studentsTable.userId,
      name: usersTable.fullName,
      registrationNumber: studentsTable.registrationNumber,
      dateOfJoining: studentsTable.dateOfJoining,
      batch: studentsTable.batch,
      department: departmentsTable.name,
      collegeName: collegesTable.name,
      departmentId: usersTable.departmentId,
    })
    .from(studentsTable)
    .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
    .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
    .leftJoin(collegesTable, eq(collegesTable.id, departmentsTable.collegeId))
    .where(eq(studentsTable.id, studentId))
    .limit(1);

    if (studentMatch.length === 0) {
      res.status(404).json({ message: "Student not found" });
      return;
    }
    const student = studentMatch[0];

    const caller = req.user!;
    if (caller.role === "student" && caller.id !== student.userId) {
      res.status(403).json({ message: "You may only view your own dashboard" });
      return;
    }
    if (["professor", "hod"].includes(caller.role) && caller.departmentId !== student.departmentId) {
      res.status(403).json({ message: "This student is outside your department" });
      return;
    }

    // Counts
    // Deleted entries are soft-deleted (deletedAt set); they are not "logged" any more.
    const caseLogsCounts = await db.select({ status: caseLogsTable.status, count: count() }).from(caseLogsTable)
      .where(and(eq(caseLogsTable.studentId, studentId), isNull(caseLogsTable.deletedAt))).groupBy(caseLogsTable.status);
    const procLogsCounts = await db.select({ status: procedureLogsTable.status, count: count() }).from(procedureLogsTable)
      .where(and(eq(procedureLogsTable.studentId, studentId), isNull(procedureLogsTable.deletedAt))).groupBy(procedureLogsTable.status);
    const acadLogsCounts = await db.select({ status: academicLogsTable.status, count: count() }).from(academicLogsTable).where(eq(academicLogsTable.studentId, studentId)).groupBy(academicLogsTable.status);

    const calcCounts = (counts: any[]) => ({
      verified: counts.find(c => c.status === "verified")?.count || 0,
      total: counts.reduce((acc, c) => acc + Number(c.count), 0)
    });

    const cases = calcCounts(caseLogsCounts);
    const procs = calcCounts(procLogsCounts);
    const acads = calcCounts(acadLogsCounts);
    const { features } = await getDepartmentFeatures(student.departmentId!);
    const clinicalWorks = features.clinicalWorks
      ? calcCounts(await db.select({ status: clinicalWorkLogsTable.status, count: count() }).from(clinicalWorkLogsTable)
        .where(and(eq(clinicalWorkLogsTable.studentId, studentId), isNull(clinicalWorkLogsTable.deletedAt))).groupBy(clinicalWorkLogsTable.status))
      : null;

    const configSourceId = await resolveConfigDepartmentId(student.departmentId!);
    const [config] = await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.departmentId, configSourceId));
    const reqCases = config?.requiredCases ?? 0;
    const pilot = caller.role === "student" || caller.role === "hod" ? await departmentCompletion(student.departmentId!,[studentId]) : null;
    const credit = pilot?.get(studentId)?.summary;
    const reqProcs = config?.requiredProcedures ?? 0;
    const reqAcad = config?.requiredAcademic ?? 0;
    const reqClinical = clinicalWorks ? await clinicalWorkTarget(configSourceId) : 0;

    // Recent Logs (simplified for dashboard). Scoped like /logs (student.ts:165-173):
    // professors see only entries they supervise; students (own) and HODs (dept-wide,
    // already enforced by studentAccess) see the rest. Excludes soft-deleted rows and
    // returns only the fields this summary needs - no clinical text, no UHID.
    const recentCaseFilter = caller.role === "professor"
      ? and(eq(caseLogsTable.studentId, studentId), eq(caseLogsTable.supervisorId, caller.id), isNull(caseLogsTable.deletedAt))
      : and(eq(caseLogsTable.studentId, studentId), isNull(caseLogsTable.deletedAt));
    const recentProcFilter = caller.role === "professor"
      ? and(eq(procedureLogsTable.studentId, studentId), eq(procedureLogsTable.supervisorId, caller.id), isNull(procedureLogsTable.deletedAt))
      : and(eq(procedureLogsTable.studentId, studentId), isNull(procedureLogsTable.deletedAt));
    const recentCases = await db.select({ id: caseLogsTable.id, date: caseLogsTable.date, status: caseLogsTable.status })
      .from(caseLogsTable).where(recentCaseFilter).orderBy(desc(caseLogsTable.createdAt)).limit(1);
    const recentProcs = await db.select({ id: procedureLogsTable.id, date: procedureLogsTable.date, status: procedureLogsTable.status })
      .from(procedureLogsTable).where(recentProcFilter).orderBy(desc(procedureLogsTable.createdAt)).limit(1);
    
    res.json({
      student: {
        id: student.id,
        name: student.name,
        registrationNumber: student.registrationNumber,
        dateOfJoining: student.dateOfJoining,
        joiningYear: student.batch,
        department: student.department || "Unassigned",
      },
      categories: [
        ...(features.hideCaseLogs ? [] : [{ id: "cases", name: "Clinical Cases Presented", logged: cases.total, required: reqCases, verified: cases.verified, percentage: Math.min(100, Math.round((cases.verified / (reqCases || 1)) * 100)) }]),
        ...(features.hideProcedureLogs || (pilot && !credit) ? [] : [{ id: "procedures", name: credit ? "Procedure target credit" : "Required Procedures", logged: procs.total, required: credit?.requiredTotal ?? reqProcs, verified: procs.verified, credited: credit?.creditedTowardTotal, percentage: Math.min(100, Math.round(((credit?.creditedTowardTotal ?? procs.verified) / (credit?.requiredTotal || reqProcs || 1)) * 100)) }]),
        ...(clinicalWorks ? [{ id: "clinicalWorks", name: "Clinical Work", logged: clinicalWorks.total, required: reqClinical, verified: clinicalWorks.verified, percentage: Math.min(100, Math.round((clinicalWorks.verified / (reqClinical || 1)) * 100)) }] : []),
        { id: "academics", name: "Academic Activities", logged: acads.total, required: reqAcad, verified: acads.verified, percentage: Math.min(100, Math.round((acads.verified / (reqAcad || 1)) * 100)) },
      ],
      recentLogs: [...(features.hideCaseLogs ? [] : recentCases), ...(features.hideProcedureLogs ? [] : recentProcs)]
    });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching dashboard");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Logs (Cases, Procedures, Academics) are fetched in one go by the frontend using /:studentId/logs
router.get("/:studentId/logs", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (isNaN(studentId)) {
      res.status(400).json({ message: "Invalid studentId format" });
      return;
    }

    // Fetch profile
    const mentorsTable = aliasedTable(usersTable, "mentors");

    const studentMatch = await db.select({
      id: studentsTable.id,
      userId: studentsTable.userId,
      name: usersTable.fullName,
      registrationNumber: studentsTable.registrationNumber,
      dateOfJoining: studentsTable.dateOfJoining,
      batch: studentsTable.batch,
      department: departmentsTable.name,
      collegeName: collegesTable.name,
      departmentId: usersTable.departmentId,
      mentorName: mentorsTable.fullName,
      mentorRole: mentorsTable.role,
      specialty: studentsTable.specialty,
    })
    .from(studentsTable)
    .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
    .leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
    .leftJoin(collegesTable, eq(collegesTable.id, departmentsTable.collegeId))
    .leftJoin(mentorsTable, eq(studentsTable.mentorId, mentorsTable.id))
    .where(eq(studentsTable.id, studentId))
    .limit(1) as unknown as Array<{
      id: number;
      userId: number;
      name: string;
      registrationNumber: string | null;
      dateOfJoining: string | null;
      batch: number | null;
      department: string | null;
      collegeName: string | null;
      departmentId: number | null;
      mentorName: string | null;
      mentorRole: string | null;
      specialty: string | null;
    }>;

    if (studentMatch.length === 0) {
      res.status(404).json({ message: "Student not found" });
      return;
    }

    const caller = req.user!;
    const student = studentMatch[0];
    if (caller.role === "student" && caller.id !== student.userId) {
      res.status(403).json({ message: "You may only view your own logbook" });
      return;
    }
    if (["professor", "hod"].includes(caller.role) && caller.departmentId !== student.departmentId) {
      res.status(403).json({ message: "This student is outside your department" });
      return;
    }

    // Faculty inspection is assignment-scoped. HODs retain department-wide oversight.
    const caseFilter = caller.role === "professor"
      ? and(eq(caseLogsTable.studentId, studentId), eq(caseLogsTable.supervisorId, caller.id), isNull(caseLogsTable.deletedAt))
      : and(eq(caseLogsTable.studentId, studentId), isNull(caseLogsTable.deletedAt));
    const procedureFilter = caller.role === "professor"
      ? and(eq(procedureLogsTable.studentId, studentId), eq(procedureLogsTable.supervisorId, caller.id), isNull(procedureLogsTable.deletedAt))
      : and(eq(procedureLogsTable.studentId, studentId), isNull(procedureLogsTable.deletedAt));
    const academicFilter = caller.role === "professor"
      ? and(eq(academicLogsTable.studentId, studentId), eq(academicLogsTable.supervisorId, caller.id))
      : eq(academicLogsTable.studentId, studentId);
    const conferenceFilter = caller.role === "professor"
      ? and(eq(conferencesTable.studentId, studentId), eq(conferencesTable.supervisorId, caller.id))
      : eq(conferencesTable.studentId, studentId);
    const clinicalWorkFilter = caller.role === "professor"
      ? and(eq(clinicalWorkLogsTable.studentId, studentId), eq(clinicalWorkLogsTable.supervisorId, caller.id), isNull(clinicalWorkLogsTable.deletedAt))
      : and(eq(clinicalWorkLogsTable.studentId, studentId), isNull(clinicalWorkLogsTable.deletedAt));

    const [caseLogsRaw, procedureLogsRaw, academicLogsRaw, conferenceLogsRaw, clinicalWorkLogsRaw] = await Promise.all([
      db.select({ log: caseLogsTable, supervisorName: usersTable.fullName })
        .from(caseLogsTable).leftJoin(usersTable, eq(caseLogsTable.supervisorId, usersTable.id))
        .where(caseFilter).orderBy(desc(caseLogsTable.createdAt)),
      db.select({ log: procedureLogsTable, supervisorName: usersTable.fullName })
        .from(procedureLogsTable).leftJoin(usersTable, eq(procedureLogsTable.supervisorId, usersTable.id))
        .where(procedureFilter).orderBy(desc(procedureLogsTable.createdAt)),
      db.select({ log: academicLogsTable, supervisorName: usersTable.fullName })
        .from(academicLogsTable).leftJoin(usersTable, eq(academicLogsTable.supervisorId, usersTable.id))
        .where(academicFilter).orderBy(desc(academicLogsTable.createdAt)),
      db.select({ log: conferencesTable, supervisorName: usersTable.fullName })
        .from(conferencesTable).leftJoin(usersTable, eq(conferencesTable.supervisorId, usersTable.id))
        .where(conferenceFilter).orderBy(desc(conferencesTable.createdAt)),
      db.select({ log: clinicalWorkLogsTable, supervisorName: usersTable.fullName })
        .from(clinicalWorkLogsTable).leftJoin(usersTable, eq(clinicalWorkLogsTable.supervisorId, usersTable.id))
        .where(clinicalWorkFilter).orderBy(desc(clinicalWorkLogsTable.createdAt)),
    ]);

    res.json({
      profile: {
        collegeName: studentMatch[0].collegeName,
        department: studentMatch[0].department || "Unassigned",
        registrationNumber: studentMatch[0].registrationNumber,
        dateOfJoining: studentMatch[0].dateOfJoining,
        joiningYear: studentMatch[0].batch,
        mentorName: studentMatch[0].mentorName,
        mentorRole: studentMatch[0].mentorRole,
        course: studentMatch[0].specialty,
      },
      caseLogs: caseLogsRaw.map((r) => ({ ...withoutCasePhotoKey(redactPsychiatryShortCaseId(r.log)), supervisorName: r.supervisorName })),
      procedureLogs: procedureLogsRaw.map((r: any) => ({ ...r.log, supervisorName: r.supervisorName })),
      academicLogs: academicLogsRaw.map((r: any) => ({ ...r.log, supervisorName: r.supervisorName })),
      conferenceLogs: conferenceLogsRaw.map((r: any) => ({ ...withoutCertificateFileKey(r.log), supervisorName: r.supervisorName })),
      clinicalWorkLogs: clinicalWorkLogsRaw.map((r: any) => ({ ...r.log, supervisorName: r.supervisorName })),
    });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching student logs");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Progress — per-item log counts (category, procedure, academic type) by verified/pending.
// Unlike /:studentId/logs above, which is assignment-scoped ("Faculty inspection is
// assignment-scoped. HODs retain department-wide oversight." — student.ts:178), this
// endpoint deliberately does NOT filter by supervisorId. Progress counts represent the
// student's total training progress across all supervisors, not what one supervisor
// personally reviewed. A professor calling this route sees the same totals as the HOD,
// because the purpose is to assess training completeness, not to scope inspection.
router.get("/:studentId/progress", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (isNaN(studentId)) {
      res.status(400).json({ message: "Invalid studentId format" });
      return;
    }

    // Defense-in-depth: re-resolve the student row and re-check departmentId,
    // mirroring /:studentId/logs (student.ts:147-176), even though studentAccess
    // (line 26) already covers this. AGENTS.md §3 treats a missing re-check as a
    // defect, not redundant code.
    const studentMatch = await db.select({
      id: studentsTable.id,
      userId: studentsTable.userId,
      departmentId: usersTable.departmentId,
    })
    .from(studentsTable)
    .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
    .where(eq(studentsTable.id, studentId))
    .limit(1);

    if (studentMatch.length === 0) {
      res.status(404).json({ message: "Student not found" });
      return;
    }

    const caller = req.user!;
    const student = studentMatch[0];
    if (caller.role === "student" && caller.id !== student.userId) {
      res.status(403).json({ message: "You may only view your own progress" });
      return;
    }
    if (["professor", "hod"].includes(caller.role) && caller.departmentId !== student.departmentId) {
      res.status(403).json({ message: "This student is outside your department" });
      return;
    }

    // All four queries filter by studentId only — no supervisorId filter.
    // See the comment block above this handler for why.
    const [caseCounts, procedureCounts, academicCounts, clinicalWorkCounts] = await Promise.all([
      // Query 1: case_logs grouped by category and status.
      // NULL category (rows predating migration 0005) is a valid group — passed through as null.
      db.select({
        category: caseLogsTable.category,
        status: caseLogsTable.status,
        count: count(),
      })
      .from(caseLogsTable)
      .where(and(eq(caseLogsTable.studentId, studentId), isNull(caseLogsTable.deletedAt)))
      .groupBy(caseLogsTable.category, caseLogsTable.status),

      // Query 2: procedure_logs grouped by procedureGroup, procedureName, competencyLevel, status.
      db.select({
        procedureGroup: procedureLogsTable.procedureGroup,
        procedureName: procedureLogsTable.procedureName,
        competencyLevel: procedureLogsTable.competencyLevel,
        status: procedureLogsTable.status,
        count: count(),
      })
      .from(procedureLogsTable)
      .where(and(eq(procedureLogsTable.studentId, studentId), isNull(procedureLogsTable.deletedAt)))
      .groupBy(procedureLogsTable.procedureGroup, procedureLogsTable.procedureName, procedureLogsTable.competencyLevel, procedureLogsTable.status),

      // Query 3: academic_logs grouped by activityType and status.
      // academic_logs has no deletedAt column — no deletedAt filter here.
      db.select({
        activityType: academicLogsTable.activityType,
        status: academicLogsTable.status,
        count: count(),
      })
      .from(academicLogsTable)
      .where(eq(academicLogsTable.studentId, studentId))
      .groupBy(academicLogsTable.activityType, academicLogsTable.status),

      // Query 4: clinical_work_logs grouped by category and status. Category only — the
      // sub-type is not needed for targets, which are set per category.
      db.select({
        category: clinicalWorkLogsTable.category,
        status: clinicalWorkLogsTable.status,
        count: count(),
      })
      .from(clinicalWorkLogsTable)
      .where(and(eq(clinicalWorkLogsTable.studentId, studentId), isNull(clinicalWorkLogsTable.deletedAt)))
      .groupBy(clinicalWorkLogsTable.category, clinicalWorkLogsTable.status),
    ]);

    // Reshape raw per-status rows into the response shape.
    // "verified" counts rows with status="verified". "pending" counts rows with
    // status="pending". Rows with status="rejected" are counted in neither.

    // --- Case categories ---
    const caseCategoryMap = new Map<string | null, { verified: number; pending: number }>();
    for (const row of caseCounts) {
      const key = row.category ?? null;
      if (!caseCategoryMap.has(key)) {
        caseCategoryMap.set(key, { verified: 0, pending: 0 });
      }
      const entry = caseCategoryMap.get(key)!;
      if (row.status === "verified") entry.verified += Number(row.count);
      // case_logs.status has no NOT NULL constraint (unlike procedure_logs.status and
      // academic_logs.status) — a NULL status is treated as pending, matching the
      // column's DEFAULT 'pending' semantics.
      else if (row.status === "pending" || row.status === null) entry.pending += Number(row.count);
    }
    const caseCategories = Array.from(caseCategoryMap.entries()).map(([value, counts]) => ({
      value,
      verified: counts.verified,
      pending: counts.pending,
    }));

    // --- Procedures (group+name totals, with byCompetency breakdown) ---
    const procedureMap = new Map<string, {
      group: string;
      name: string;
      verified: number;
      pending: number;
      competencyMap: Map<string, { verified: number; pending: number }>;
    }>();
    for (const row of procedureCounts) {
      const key = `${row.procedureGroup}\0${row.procedureName}`;
      if (!procedureMap.has(key)) {
        procedureMap.set(key, {
          group: row.procedureGroup,
          name: row.procedureName,
          verified: 0,
          pending: 0,
          competencyMap: new Map(),
        });
      }
      const entry = procedureMap.get(key)!;
      if (row.status === "verified") entry.verified += Number(row.count);
      else if (row.status === "pending") entry.pending += Number(row.count);

      if (!entry.competencyMap.has(row.competencyLevel)) {
        entry.competencyMap.set(row.competencyLevel, { verified: 0, pending: 0 });
      }
      const compEntry = entry.competencyMap.get(row.competencyLevel)!;
      if (row.status === "verified") compEntry.verified += Number(row.count);
      else if (row.status === "pending") compEntry.pending += Number(row.count);
    }
    const procedures = Array.from(procedureMap.values()).map((entry) => ({
      group: entry.group,
      name: entry.name,
      verified: entry.verified,
      pending: entry.pending,
      byCompetency: Array.from(entry.competencyMap.entries()).map(([level, counts]) => ({
        level,
        verified: counts.verified,
        pending: counts.pending,
      })),
    }));

    // --- Academics ---
    const academicMap = new Map<string, { verified: number; pending: number }>();
    for (const row of academicCounts) {
      if (!academicMap.has(row.activityType)) {
        academicMap.set(row.activityType, { verified: 0, pending: 0 });
      }
      const entry = academicMap.get(row.activityType)!;
      if (row.status === "verified") entry.verified += Number(row.count);
      else if (row.status === "pending") entry.pending += Number(row.count);
    }
    const academics = Array.from(academicMap.entries()).map(([value, counts]) => ({
      value,
      verified: counts.verified,
      pending: counts.pending,
    }));

    // --- Clinical work ---
    const clinicalWorkMap = new Map<string, { verified: number; pending: number }>();
    for (const row of clinicalWorkCounts) {
      if (!clinicalWorkMap.has(row.category)) clinicalWorkMap.set(row.category, { verified: 0, pending: 0 });
      const entry = clinicalWorkMap.get(row.category)!;
      if (row.status === "verified") entry.verified += Number(row.count);
      else if (row.status === "pending") entry.pending += Number(row.count);
    }
    const clinicalWorks = Array.from(clinicalWorkMap.entries()).map(([value, counts]) => ({
      value,
      verified: counts.verified,
      pending: counts.pending,
    }));

    // Counts only — no patient text, no UHID, no free-text field (AGENTS.md §8).
    res.json({ caseCategories, procedures, academics, clinicalWorks });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching student progress");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Postings
router.get("/:studentId/postings", async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;
    // studentAccess has already confirmed the student is in the caller's department.
    const { features } = await getDepartmentFeatures(caller.departmentId!);
    if (features.hidePostings) {
      res.json({ options: [], data: [] });
      return;
    }
    // A department that logs postings as free text (freeTextPostingUnit) names no supervisor,
    // so its postings cannot be scoped per faculty member: its faculty see them all.
    const facultySeesAllPostings = !!features.freeTextPostingUnit;

    // Same supervisor scoping as /logs (student.ts:165-173): professors see only the
    // postings they supervise (unless facultySeesAllPostings); students (own) and HODs
    // (dept-wide, already enforced by studentAccess) see the rest.
    const postingsFilter = (caller.role === "professor" && !facultySeesAllPostings)
      ? and(eq(postingsTable.studentId, studentId), eq(postingsTable.supervisorId, caller.id))
      : eq(postingsTable.studentId, studentId);
    const data = await db
      .select({
        id: postingsTable.id,
        ward: postingsTable.ward,
        startDate: postingsTable.startDate,
        endDate: postingsTable.endDate,
        supervisorId: postingsTable.supervisorId,
        supervisorName: usersTable.fullName,
        status: postingsTable.status,
        facultyRemarks: postingsTable.facultyRemarks,
      })
      .from(postingsTable)
      .leftJoin(usersTable, eq(postingsTable.supervisorId, usersTable.id))
      .where(postingsFilter)
      .orderBy(desc(postingsTable.createdAt));
      
    const configSourceId = await resolveConfigDepartmentId(req.user!.departmentId!);
    const options = await db.select({ name: departmentCatalogTable.value }).from(departmentCatalogTable)
      .where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "posting")));
    res.json({ options: options.map((item) => item.name), data });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching postings");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/:studentId/postings", requireResidentWriteAccess, validate(z.object({ ward: nameSchema, startDate: dateSchema, endDate: dateSchema,
  supervisorId: idSchema.optional().nullable(), unitHeadName: z.string().trim().max(160).nullable().optional() }).strict().refine((v) => v.endDate >= v.startDate, "End date must be on or after start date")), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const { ward, postingName, startDate, endDate, supervisorId, unitHeadName } = req.body;
    // Free-text postings name no catalog ward and need no supervisor; without one, they are verified.
    const { features } = await getDepartmentFeatures(req.user!.departmentId!);
    if (features.hidePostings) {
      res.status(403).json({ message: "Postings are disabled for your department" });
      return;
    }
    if (unitHeadName !== undefined && !features.extendedLogbookFields) {
      res.status(403).json({ message: "Extended posting fields are not enabled for your department" });
      return;
    }
    const freeTextPostings = !!features.freeTextPostingUnit;
    const allowOtherPosting = features.postingOtherOption === true;
    
    if (!freeTextPostings && !supervisorId) {
      res.status(400).json({ message: "Supervisor is required" }); return;
    }

    const configSourceId = await resolveConfigDepartmentId(req.user!.departmentId!);
    const [option] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
      eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "posting"), eq(departmentCatalogTable.value, ward))).limit(1);
    if (!freeTextPostings && !option && !allowOtherPosting) {
      res.status(400).json({ message: "Select a posting from your department" }); return;
    }
    if (supervisorId && !(await validateSupervisor(Number(supervisorId), req.user!.departmentId!))) {
      res.status(400).json({ message: "Select a valid supervisor from your department" }); return;
    }
    
    const [inserted] = await db.insert(postingsTable).values({
      studentId,
      ward,
      startDate,
      endDate,
      supervisorId: supervisorId ? parseInt(supervisorId, 10) : null,
      unitHeadName: unitHeadName ?? null,
      status: (freeTextPostings && !supervisorId) ? "verified" : "pending"
    }).returning();
    res.status(201).json({ success: true, posting: inserted });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error creating posting");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Leave Records
router.get("/:studentId/leave-balance", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;

    if (caller.role === "student") {
      const [ownProfile] = await db
        .select({ id: studentsTable.id })
        .from(studentsTable)
        .where(eq(studentsTable.userId, caller.id));
      if (!ownProfile || ownProfile.id !== studentId) {
        res.status(403).json({ message: "Forbidden: you may only view your own leave balance" });
        return;
      }
    } else if (caller.role === "professor" || caller.role === "hod") {
      // Missing scope must fail closed (AGENTS.md sec 3) - a professor/HOD with no
      // department assignment gets no data, never every department's.
      if (caller.departmentId === null) {
        res.status(403).json({ message: "Your account needs a department assignment" });
        return;
      }
      const [studentUser] = await db
        .select({ departmentId: usersTable.departmentId })
        .from(studentsTable)
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(eq(studentsTable.id, studentId));
      if (!studentUser) {
        res.status(404).json({ message: "Student not found" });
        return;
      }
      if (studentUser.departmentId !== caller.departmentId) {
        res.status(403).json({ message: "Forbidden: student is in a different department" });
        return;
      }
    }

    const currentYear = new Date().getFullYear().toString();
    
    const configSourceId = await resolveConfigDepartmentId(caller.departmentId!);
    const leaveTypes = await db.select({ name: departmentCatalogTable.name, value: departmentCatalogTable.value, required: departmentCatalogTable.required }).from(departmentCatalogTable).where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "leave_type")));
    
    const relevantLeaves = await db.select({
      leaveType: leaveRecordsTable.leaveType,
      startDate: leaveRecordsTable.startDate,
      endDate: leaveRecordsTable.endDate
    })
    .from(leaveRecordsTable)
    .where(sql`${leaveRecordsTable.studentId} = ${studentId} AND ${leaveRecordsTable.status} IN ('approved', 'pending') AND ${leaveRecordsTable.startDate} LIKE ${currentYear + '-%'}`);

    const usedMap: Record<string, number> = {};
    for (const l of relevantLeaves) {
      if (!l.startDate || !l.endDate) continue;
      const start = new Date(l.startDate);
      const end = new Date(l.endDate);
      const diffTime = end.getTime() - start.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
      
      if (diffDays > 0) {
        usedMap[l.leaveType] = (usedMap[l.leaveType] || 0) + diffDays;
      }
    }

    const balances: Record<string, { used: number, total: number | null }> = {};
    for (const type of leaveTypes) {
      if (caller.role === "student" && type.name.toLowerCase().includes("maternity")) continue;
      balances[type.value] = { used: usedMap[type.value] || 0, total: type.required || null };
    }
    res.json(balances);
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching leave balance");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/:studentId/leave-records", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    // Leave reasons can disclose a health condition (AGENTS.md sec 8). Unlike the other
    // student.ts record types, no supervisor relationship exists for leave - the owning
    // student and the department HOD are the only legitimate readers. Body matches
    // studentAccess's own 403 exactly (middlewares/student-access.ts:16): a professor's
    // rejection here must not be distinguishable from "no such student" or this becomes
    // a second way to enumerate which students exist, the exact leak studentAccess's
    // uniform 403 exists to close (docs/SECURITY_FIXES.md sec 1b).
    if (req.user!.role === "professor") {
      res.status(403).json({ message: "Student is outside your access scope" });
      return;
    }
    const data = await db.select().from(leaveRecordsTable).where(eq(leaveRecordsTable.studentId, studentId)).orderBy(desc(leaveRecordsTable.createdAt));
    res.json({ data: data.map(d => ({ ...d, number: d.id })) }); // Map id to number for frontend compat
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

// Daily Attendance for student
router.get("/:studentId/attendance", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (isNaN(studentId)) {
      res.status(400).json({ message: "Invalid studentId" });
      return;
    }
    const caller = req.user!;

    // Resolve student (AGENTS.md sec 3 & sec 4)
    const [student] = await db
      .select({ id: studentsTable.id, userId: studentsTable.userId, departmentId: usersTable.departmentId })
      .from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId))
      .limit(1);

    if (!student) {
      res.status(404).json({ message: "Student not found" });
      return;
    }

    if (caller.role === "student") {
      if (student.userId !== caller.id) {
        res.status(403).json({ message: "Forbidden: you may only view your own attendance" });
        return;
      }
    } else if (caller.role === "professor" || caller.role === "hod") {
      if (!caller.departmentId || student.departmentId !== caller.departmentId) {
        res.status(403).json({ message: "Forbidden: student is outside your department" });
        return;
      }
    } else if (caller.role !== "admin" && caller.role !== "superadmin") {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    const records = await db
      .select({
        id: attendanceLogsTable.id,
        studentId: attendanceLogsTable.studentId,
        date: attendanceLogsTable.date,
        clockIn: attendanceLogsTable.clockIn,
        clockOut: attendanceLogsTable.clockOut,
        status: attendanceLogsTable.status,
        verifiedBy: attendanceLogsTable.verifiedBy,
        verifierName: usersTable.fullName,
        createdAt: attendanceLogsTable.createdAt,
      })
      .from(attendanceLogsTable)
      .leftJoin(usersTable, eq(attendanceLogsTable.verifiedBy, usersTable.id))
      .where(eq(attendanceLogsTable.studentId, studentId))
      .orderBy(desc(attendanceLogsTable.date));

    res.json({ data: records });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching student attendance");
    res.status(500).json({ message: "Internal server error" });
  }
});

function summarizeAttendanceMonth(rows: Array<{ date: string; status: string }>, month: string) {
  let presentUnits = 0;
  let workingDays = 0;
  let weeklyOffDays = 0;
  let leaveDays = 0;
  for (const row of rows) {
    if (!row.date.startsWith(month + "-")) continue;
    if (row.status === "weekly_off") {
      weeklyOffDays += 1;
      continue;
    }
    workingDays += 1;
    if (row.status === "present") presentUnits += 1;
    else if (row.status === "half_day") presentUnits += 0.5;
    else if (row.status === "leave") leaveDays += 1;
  }
  const presentDays = Math.round(presentUnits);
  const attendancePercent = workingDays > 0 ? Math.round((presentUnits / workingDays) * 100) : 0;
  return {
    month,
    presentDays,
    workingDays,
    weeklyOffDays,
    leaveDays,
    attendancePercent,
    eligible: workingDays > 0 && attendancePercent >= 80,
  };
}

router.get("/:studentId/attendance/monthly-summary", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (isNaN(studentId) || studentId < 1) { res.status(400).json({ message: "Invalid studentId" }); return; }
    const caller = req.user!;

    const [student] = await db
      .select({
        id: studentsTable.id,
        userId: studentsTable.userId,
        departmentId: usersTable.departmentId,
        trainingExtensionDays: studentsTable.trainingExtensionDays,
        trainingExtensionReason: studentsTable.trainingExtensionReason,
      })
      .from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId))
      .limit(1);

    if (!student) { res.status(404).json({ message: "Student not found" }); return; }

    if (caller.role === "student") {
      if (student.userId !== caller.id) { res.status(403).json({ message: "Forbidden: you may only view your own attendance" }); return; }
    } else if (caller.role === "professor" || caller.role === "hod") {
      if (!caller.departmentId || student.departmentId !== caller.departmentId) {
        res.status(403).json({ message: "Forbidden: student is outside your department" });
        return;
      }
    } else {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    const { features } = await getDepartmentFeatures(student.departmentId!);
    if (!features.pgmerAttendanceRules) {
      res.status(403).json({ message: "Monthly attendance eligibility rules are not enabled for this department" });
      return;
    }

    const logs = await db
      .select({ date: attendanceLogsTable.date, status: attendanceLogsTable.status })
      .from(attendanceLogsTable)
      .where(eq(attendanceLogsTable.studentId, studentId));

    const signoffs = await db
      .select({
        month: attendanceMonthlySignoffsTable.month,
        countersignedBy: attendanceMonthlySignoffsTable.countersignedBy,
        countersignedAt: attendanceMonthlySignoffsTable.countersignedAt,
        remarks: attendanceMonthlySignoffsTable.remarks,
        signerName: usersTable.fullName,
      })
      .from(attendanceMonthlySignoffsTable)
      .leftJoin(usersTable, eq(attendanceMonthlySignoffsTable.countersignedBy, usersTable.id))
      .where(eq(attendanceMonthlySignoffsTable.studentId, studentId));

    const monthKeys = new Set<string>();
    for (const row of logs) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(row.date)) monthKeys.add(row.date.slice(0, 7));
    }
    for (const s of signoffs) monthKeys.add(s.month);

    const signoffMap = new Map(signoffs.map((s) => [s.month, s]));
    const months = [...monthKeys].sort().reverse().map((month) => {
      const summary = summarizeAttendanceMonth(logs, month);
      const signoff = signoffMap.get(month);
      return {
        ...summary,
        countersignature: signoff ? {
          countersignedBy: signoff.countersignedBy,
          signerName: signoff.signerName,
          countersignedAt: signoff.countersignedAt.toISOString(),
          remarks: signoff.remarks,
        } : null,
      };
    });

    res.json({
      studentId,
      minimumRequiredPercent: 80,
      trainingExtensionDays: student.trainingExtensionDays,
      trainingExtensionReason: student.trainingExtensionReason,
      months,
    });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching monthly attendance summary");
    res.status(500).json({ message: "Internal server error" });
  }
});
router.post("/:studentId/leave-records", requireResidentWriteAccess, validate(z.object({ startDate: dateSchema, endDate: dateSchema,
  leaveType: z.string().trim().min(1),
  reason: z.string().trim().min(1).max(4000) }).strict().refine((v) => v.endDate >= v.startDate, "End date must be on or after start date")), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const { fromDate, toDate, leaveType, reason, startDate, endDate } = req.body;
    
    const [studentUser] = await db.select({ departmentId: usersTable.departmentId }).from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id)).where(eq(studentsTable.id, studentId)).limit(1);
    
    if (!studentUser) {
      res.status(404).json({ message: "Student not found" });
      return;
    }

    const configSourceId = await resolveConfigDepartmentId(studentUser.departmentId!);
    const result = await db.transaction(async (tx) => {
      const hashBuffer = crypto.createHash("md5").update(`leave_lock_${studentId}`).digest();
      const hash = hashBuffer.readInt32BE(0);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${hash})`);

      const [catalogEntry] = await tx.select().from(departmentCatalogTable)
        .where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "leave_type"), eq(departmentCatalogTable.value, leaveType))).limit(1);

      if (!catalogEntry) {
        return { status: 400, body: { message: "Invalid leave type for this department" } };
      }

      const splits = splitLeaveDaysByYear(String(startDate || fromDate), String(endDate || toDate));
      if (splits.length === 0) {
        return { status: 400, body: { message: "End date must be after start date" } };
      }

      const relevantLeaves = await tx.select({ startDate: leaveRecordsTable.startDate, endDate: leaveRecordsTable.endDate })
        .from(leaveRecordsTable)
        .where(and(
           eq(leaveRecordsTable.studentId, studentId),
           eq(leaveRecordsTable.leaveType, leaveType),
           inArray(leaveRecordsTable.status, ['approved', 'pending'])
        ));
      
      const usedByYear: Record<string, number> = {};
      for (const l of relevantLeaves) {
        if (!l.startDate || !l.endDate) continue;
        const lSplits = splitLeaveDaysByYear(String(l.startDate), String(l.endDate));
        for (const s of lSplits) {
          usedByYear[s.year] = (usedByYear[s.year] || 0) + s.days;
        }
      }

      if (catalogEntry.required > 0) {
        for (const split of splits) {
          const used = usedByYear[split.year] || 0;
          if (used + split.days > catalogEntry.required) {
             return { status: 400, body: { message: `Requested leave exceeds remaining balance for ${split.year} (Available: ${catalogEntry.required - used} days)` } };
          }
        }
      }

      const [inserted] = await tx.insert(leaveRecordsTable).values({
        studentId,
        startDate: startDate || fromDate,
        endDate: endDate || toDate,
        leaveType,
        reason,
        status: "pending"
      }).returning();
      
      return { status: 201, body: { success: true, leave: { ...inserted, number: inserted.id } } };
    });

    res.status(result.status).json(result.body);
  } catch (error) {
    // Never the error object itself: a failed insert throws DrizzleQueryError, whose
    // message carries the SQL plus every bound parameter - including the leave reason,
    // which can disclose a health condition (AGENTS.md sec 8). Id and status code only,
    // matching app.ts:96.
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Leave POST error");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Assessments — GET is auth-required with ownership/department check
router.get("/:studentId/assessments", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;

    if (caller.role === "student") {
      // Students may only read their own assessments
      const [ownProfile] = await db
        .select({ id: studentsTable.id })
        .from(studentsTable)
        .where(eq(studentsTable.userId, caller.id));
      if (!ownProfile || ownProfile.id !== studentId) {
        res.status(403).json({ message: "Forbidden: you may only view your own assessments" });
        return;
      }
    } else if (caller.role === "professor" || caller.role === "hod") {
      // Professors/HODs may only read assessments for students in their department.
      // Missing scope must fail closed (AGENTS.md sec 3) - a professor/HOD with no
      // department assignment gets no data, never every department's.
      if (caller.departmentId === null) {
        res.status(403).json({ message: "Your account needs a department assignment" });
        return;
      }
      const [studentUser] = await db
        .select({ departmentId: usersTable.departmentId })
        .from(studentsTable)
        .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
        .where(eq(studentsTable.id, studentId));
      if (!studentUser) {
        res.status(404).json({ message: "Student not found" });
        return;
      }
      if (studentUser.departmentId !== caller.departmentId) {
        res.status(403).json({ message: "Forbidden: student is not in your department" });
        return;
      }
    }
    // admin role: no restriction

    // Same supervisor scoping as /logs (student.ts:165-173): a professor sees only the
    // assessments they themselves recorded; students (own) and HODs (dept-wide, already
    // enforced above and by studentAccess) see the rest.
    const assessmentsFilter = caller.role === "professor"
      ? and(eq(assessmentsTable.studentId, studentId), eq(assessmentsTable.assessorId, caller.id))
      : eq(assessmentsTable.studentId, studentId);
    const data = await db
      .select({
        id: assessmentsTable.id,
        number: assessmentsTable.id,
        examName: assessmentsTable.examName,
        type: assessmentsTable.type,
        date: assessmentsTable.date,
        marks: assessmentsTable.marks,
        maximum: sql`100`.as("maximum"),
        assessorId: assessmentsTable.assessorId,
        assessorName: usersTable.fullName
      })
      .from(assessmentsTable)
      .leftJoin(usersTable, eq(assessmentsTable.assessorId, usersTable.id))
      .where(assessmentsFilter)
      .orderBy(desc(assessmentsTable.createdAt));
    res.json(data);
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching assessments");
    res.status(500).json({ message: "Internal server error" });
  }
});

// POST /students/:studentId/assessments — professors only; assessorId set server-side
router.post("/:studentId/assessments", requireAuth, requireRole(["professor", "hod"]), validate(z.object({ examName: nameSchema,
  type: z.enum(["quarterly", "annual", "continuous", "half_yearly"]), date: dateSchema, marks: z.coerce.number().int().min(0).max(100) }).strict()), async (req, res) => {
  try {
    const professorId = req.user!.id;
    const professorDeptId = req.user!.departmentId;
    const studentId = parseInt(String(req.params.studentId), 10);

    // Validate the student belongs to the professor's department
    const [student] = await db
      .select({ id: studentsTable.id, userId: studentsTable.userId, mentorId: studentsTable.mentorId })
      .from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId));

    if (!student) {
      res.status(404).json({ message: "Student not found" });
      return;
    }

    const [studentUser] = await db
      .select({ departmentId: usersTable.departmentId })
      .from(usersTable)
      .where(eq(usersTable.id, student.userId));

    // Missing scope must fail closed (AGENTS.md sec 3) - null !== null is false, so the
    // old && form let a professor with no department create an assessment for anyone.
    if (professorDeptId === null || studentUser?.departmentId !== professorDeptId) {
      res.status(403).json({ message: "Student does not belong to your department" });
      return;
    }

    if (req.user!.role === "professor" && student.mentorId !== req.user!.id) {
      res.status(403).json({ message: "Only the resident's mentor or the HOD can add an assessment" });
      return;
    }

    const { examName, type, date, marks } = req.body;
    if (!examName || marks === undefined) {
      res.status(400).json({ message: "examName and marks are required" });
      return;
    }

    const [inserted] = await db.insert(assessmentsTable).values({
      examName,
      type: type || "quarterly",
      date: date || new Date().toISOString().slice(0, 10),
      marks: parseInt(marks, 10) || 0,
      assessorId: professorId,   // always set from JWT — never client-supplied
      studentId
    }).returning();
    res.status(201).json(inserted);
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error creating assessment");
    res.status(500).json({ message: "Internal server error" });
  }
});

// PATCH /students/:studentId/assessments/:assessmentId — edit score/details
router.patch("/:studentId/assessments/:assessmentId", requireAuth, requireRole(["professor", "hod"]), validate(z.object({
  examName: nameSchema.optional(), type: z.enum(["quarterly", "annual", "continuous", "half_yearly"]).optional(),
  date: dateSchema.optional(), marks: z.coerce.number().int().min(0).max(100).optional()
}).strict()), async (req, res) => {
  try {
    const caller = req.user!;
    const studentId = parseInt(String(req.params.studentId), 10);
    const assessmentId = parseInt(String(req.params.assessmentId), 10);
    if (isNaN(studentId) || isNaN(assessmentId)) { res.status(400).json({ message: "Invalid id format" }); return; }

    const [assessment] = await db.select({ id: assessmentsTable.id, assessorId: assessmentsTable.assessorId })
      .from(assessmentsTable).where(and(eq(assessmentsTable.id, assessmentId), eq(assessmentsTable.studentId, studentId))).limit(1);
    
    if (!assessment) { res.status(404).json({ message: "Assessment not found" }); return; }

    if (caller.role === "professor" && assessment.assessorId !== caller.id) {
      res.status(403).json({ message: "You may only edit assessments you recorded" }); return;
    }

    const [studentUser] = await db.select({ departmentId: usersTable.departmentId })
      .from(studentsTable).innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId)).limit(1);

    if (!studentUser || studentUser.departmentId !== caller.departmentId) {
      res.status(403).json({ message: "Student is outside your department" }); return;
    }

    const updateSet: any = {};
    if (req.body.examName !== undefined) updateSet.examName = req.body.examName;
    if (req.body.type !== undefined) updateSet.type = req.body.type;
    if (req.body.date !== undefined) updateSet.date = req.body.date;
    if (req.body.marks !== undefined) updateSet.marks = req.body.marks;

    if (Object.keys(updateSet).length === 0) { res.json({ message: "No updates provided" }); return; }

    const [updated] = await db.update(assessmentsTable).set(updateSet)
      .where(eq(assessmentsTable.id, assessmentId)).returning();
    res.json(updated);
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, assessmentId: req.params.assessmentId, status: 500 }, "Error updating assessment");
    res.status(500).json({ message: "Internal server error" });
  }
});

// DELETE /students/:studentId/assessments/:assessmentId
router.delete("/:studentId/assessments/:assessmentId", requireAuth, requireRole(["professor", "hod"]), async (req, res) => {
  try {
    const caller = req.user!;
    const studentId = parseInt(String(req.params.studentId), 10);
    const assessmentId = parseInt(String(req.params.assessmentId), 10);
    if (isNaN(studentId) || isNaN(assessmentId)) { res.status(400).json({ message: "Invalid id format" }); return; }

    const [assessment] = await db.select({ id: assessmentsTable.id, assessorId: assessmentsTable.assessorId })
      .from(assessmentsTable).where(and(eq(assessmentsTable.id, assessmentId), eq(assessmentsTable.studentId, studentId))).limit(1);
    
    if (!assessment) { res.status(404).json({ message: "Assessment not found" }); return; }

    if (caller.role === "professor" && assessment.assessorId !== caller.id) {
      res.status(403).json({ message: "You may only delete assessments you recorded" }); return;
    }

    const [studentUser] = await db.select({ departmentId: usersTable.departmentId })
      .from(studentsTable).innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId)).limit(1);

    if (!studentUser || studentUser.departmentId !== caller.departmentId) {
      res.status(403).json({ message: "Student is outside your department" }); return;
    }

    await db.delete(assessmentsTable).where(eq(assessmentsTable.id, assessmentId));
    res.json({ message: "Assessment deleted" });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, assessmentId: req.params.assessmentId, status: 500 }, "Error deleting assessment");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/:studentId/thesis", async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;
    // A thesis has two possible supervisors - guide and co-guide - so scoping mirrors
    // /logs (student.ts:165-173) against either, not a single supervisorId column.
    const thesisFilter = caller.role === "professor"
      ? and(eq(researchTable.studentId, studentId), or(eq(researchTable.guideId, caller.id), eq(researchTable.coGuideId, caller.id)))
      : eq(researchTable.studentId, studentId);
    const match = await db.select().from(researchTable).where(thesisFilter).limit(1);
    res.json({ data: match.length > 0 ? match[0] : null });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});


const optionalDate = z.union([dateSchema, z.literal(""), z.null()]).transform((v) => v || null);
router.post("/:studentId/thesis", requireResidentWriteAccess, validate(z.object({ thesisTitle: z.string().trim().min(1).max(4000), guideId: idSchema,
  coGuideId: idSchema.nullable(), protocolSubmissionDate: optionalDate, iecClearanceDate: optionalDate,
  dataCollectionStartDate: optionalDate, dataCollectionEndDate: optionalDate, submissionDate: optionalDate,
  statisticalAnalysisStatus: z.enum(["pending", "submitted", "approved"]).optional(),
  statisticalAnalysisDate: optionalDate.optional() }).strict()), async (req, res) => {
  const body = req.body;
  if (body.statisticalAnalysisStatus !== undefined || body.statisticalAnalysisDate !== undefined) {
    const { features } = await getDepartmentFeatures(req.user!.departmentId!);
    if (!features.extendedLogbookFields) {
      res.status(403).json({ message: "Extended thesis fields are not enabled for your department" });
      return;
    }
  }
  if (!(await validateSupervisor(body.guideId, req.user!.departmentId!)) ||
    (body.coGuideId && !(await validateSupervisor(body.coGuideId, req.user!.departmentId!)))) {
    res.status(400).json({ message: "Select guides from your department" }); return;
  }
  if (body.dataCollectionStartDate && body.dataCollectionEndDate && body.dataCollectionEndDate < body.dataCollectionStartDate) {
    res.status(400).json({ message: "Data collection end date must follow the start date" }); return;
  }
  const [row] = await db.insert(researchTable).values({ ...body, studentId: Number(req.params.studentId) })
    .onConflictDoUpdate({ target: researchTable.studentId, set: { ...body, updatedAt: new Date() } }).returning();
  res.json({ data: row });
});

// The internal storage key never leaves the server. File type, size and name may be returned;
// the client works out "has a file" from certificateFileType / photoFileType.
function withoutCertificateFileKey<T extends { certificateFileKey?: unknown }>(row: T): Omit<T, "certificateFileKey"> {
  const { certificateFileKey: _key, ...rest } = row;
  return rest;
}

function withoutCasePhotoKey<T extends { photoFileKey?: unknown }>(row: T): Omit<T, "photoFileKey"> {
  const { photoFileKey: _key, ...rest } = row;
  return rest;
}

router.get("/:studentId/certifications", async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;

    // Professors may only see certifications for their direct mentees (studentsTable.mentorId = caller.id).
    // Leave-records remain a separate 403 because they can disclose health conditions (AGENTS.md §8).
    // Certifications carry no such sensitivity — but we still scope them to mentee relationship.
    if (caller.role === "professor") {
      const [mentee] = await db
        .select({ id: studentsTable.id })
        .from(studentsTable)
        .where(and(eq(studentsTable.id, studentId), eq(studentsTable.mentorId, caller.id)))
        .limit(1);
      if (!mentee) {
        res.status(403).json({ message: "Student is outside your access scope" });
        return;
      }
    }
    const rows = await db.select().from(certificationsTable).where(eq(certificationsTable.studentId, Number(req.params.studentId))).orderBy(desc(certificationsTable.createdAt));
    res.json(rows.map(withoutCertificateFileKey));
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching certifications");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/:studentId/certifications", requireResidentWriteAccess, validate(z.object({ title: nameSchema, provider: nameSchema, issueDate: dateSchema,
  expiryDate: dateSchema, certificateUrl: z.string().url().max(2000).refine((value) => new URL(value).protocol === "https:", "Use an HTTPS URL").optional(),
  certificateNumber: z.string().trim().max(120).nullable().optional()
}).strict().refine((v) => v.expiryDate >= v.issueDate, "Expiry must be on or after issue date")), async (req, res) => {
  if (req.body.certificateNumber !== undefined) {
    const { features } = await getDepartmentFeatures(req.user!.departmentId!);
    if (!features.extendedLogbookFields) {
      res.status(403).json({ message: "Extended certification fields are not enabled for your department" });
      return;
    }
  }
  const [row] = await db.insert(certificationsTable).values({ ...req.body, studentId: Number(req.params.studentId),
    issueDate: new Date(req.body.issueDate + "T00:00:00Z"), expiryDate: new Date(req.body.expiryDate + "T00:00:00Z") }).returning();
  res.status(201).json(withoutCertificateFileKey(row));
});

// ── Certificate files (private R2 object, proxied through this API) ──────────
const CERT_IMAGE_MAX_BYTES = 1024 * 1024;
const CERT_PDF_MAX_BYTES = 2 * 1024 * 1024;
const CERT_STORAGE_LIMIT_BYTES = 8 * 1024 * 1024 * 1024; // 80% of the 10 GB R2 free allowance
const CERT_STUDENT_STORAGE_LIMIT_BYTES = 50 * 1024 * 1024; // per-student cap, 50 MB, developer decision 2026-11-29

// The type is decided from the first bytes, never from the request Content-Type.
function detectCertificateFileType(b: Buffer): { type: string; ext: string } | null {
  if (b.length >= 5 && b.subarray(0, 5).toString("latin1") === "%PDF-") return { type: "application/pdf", ext: "pdf" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: "image/png", ext: "png" };
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

function sanitiseCertificateFileName(raw: unknown, ext: string): string {
  let name = typeof raw === "string" ? raw : "";
  try { name = decodeURIComponent(name); } catch { /* keep the raw header value */ }
  name = name.split(/[\\/]/).pop() ?? "";
  name = name.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 120);
  return name || `certificate.${ext}`;
}

router.put("/:studentId/certifications/:certId/file", requireAuth, express.raw({ type: () => true, limit: "5mb" }), async (req, res) => {
  const certId = String(req.params.certId);
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (!isUuid(certId)) { res.status(404).json({ message: "Log not found" }); return; }
    const guard = await studentEditGuard(req, res, certificationsTable, certId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    // Same statuses as PATCH /certifications/:certId, which only updates pending rows.
    if (guard.log!.status !== "pending") { res.status(400).json({ message: "Only pending certificates can be changed" }); return; }

    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) { res.status(400).json({ message: "No file received" }); return; }
    const detected = detectCertificateFileType(bytes);
    if (!detected) { res.status(415).json({ message: "Only JPG, PNG, WebP or PDF files are accepted" }); return; }
    const limit = detected.type === "application/pdf" ? CERT_PDF_MAX_BYTES : CERT_IMAGE_MAX_BYTES;
    if (bytes.length > limit) { res.status(413).json({ message: "File is too large" }); return; }

    const [{ total }] = await db.select({ total: sql<string>`coalesce(sum(${certificationsTable.certificateFileSize}), 0)::bigint` }).from(certificationsTable);
    if (Number(total) > CERT_STORAGE_LIMIT_BYTES) { res.status(507).json({ message: "File storage is full" }); return; }

    const [{ studentTotal: rawStudentTotal }] = await db
      .select({ studentTotal: sql<string>`coalesce(sum(${certificationsTable.certificateFileSize}), 0)::bigint` })
      .from(certificationsTable)
      .where(eq(certificationsTable.studentId, studentId));
    const studentTotal = Number(rawStudentTotal) - (guard.log!.certificateFileSize ?? 0);
    // Two simultaneous uploads by one student can overshoot the cap by at most one file (<= 2 MB); no lock is added by design.
    if (studentTotal + bytes.length > CERT_STUDENT_STORAGE_LIMIT_BYTES) {
      res.status(413).json({ message: "You have reached your certificate storage limit" });
      return;
    }

    const storage = getFileStorage();
    const key = newCertificateFileKey();
    const previousKey: string | null = guard.log!.certificateFileKey ?? null;
    await storage.put(key, bytes, detected.type);
    const removeNewObject = async () => {
      try { await storage.delete(key); } catch { req.log.error({ certId, status: 500 }, "Certificate file cleanup failed"); }
    };
    let updated;
    try {
      // Conditional on the key we read: of two concurrent uploads only one can win.
      [updated] = await db.update(certificationsTable).set({
        certificateFileKey: key, certificateFileType: detected.type, certificateFileSize: bytes.length,
        certificateFileName: sanitiseCertificateFileName(req.headers["x-file-name"], detected.ext),
      }).where(and(eq(certificationsTable.id, certId), eq(certificationsTable.studentId, studentId),
        eq(certificationsTable.status, "pending"),
        previousKey === null ? isNull(certificationsTable.certificateFileKey) : eq(certificationsTable.certificateFileKey, previousKey))).returning();
    } catch (dbError) {
      await removeNewObject();
      throw dbError;
    }
    if (!updated) {
      await removeNewObject();
      res.status(409).json({ message: "This certificate changed while uploading. Please try again." }); return;
    }
    if (previousKey) {
      try { await storage.delete(previousKey); } catch { req.log.error({ certId, status: 500 }, "Previous certificate file delete failed"); }
    }
    res.json(withoutCertificateFileKey(updated));
  } catch (error) {
    // Never echo the error: storage and query errors can carry request details.
    req.log.error({ certId, status: 500 }, "Error uploading certificate file");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/:studentId/certifications/:certId/file", async (req, res) => {
  const certId = String(req.params.certId);
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;
    if (caller.role === "professor") {
      const [mentee] = await db.select({ id: studentsTable.id }).from(studentsTable)
        .where(and(eq(studentsTable.id, studentId), eq(studentsTable.mentorId, caller.id))).limit(1);
      if (!mentee) { res.status(403).json({ message: "Student is outside your access scope" }); return; }
    }
    if (!isUuid(certId)) { res.status(404).json({ message: "Certificate file not found" }); return; }
    const [cert] = await db.select({ key: certificationsTable.certificateFileKey, type: certificationsTable.certificateFileType,
      name: certificationsTable.certificateFileName }).from(certificationsTable)
      .where(and(eq(certificationsTable.id, certId), eq(certificationsTable.studentId, studentId))).limit(1);
    if (!cert || !cert.key || !cert.type) { res.status(404).json({ message: "Certificate file not found" }); return; }
    const stored = await getFileStorage().get(cert.key);
    if (!stored) { res.status(404).json({ message: "Certificate file not found" }); return; }
    const name = cert.name ?? "certificate";
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/[\\"]/g, "_");
    res.setHeader("Content-Type", cert.type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader("Cache-Control", "no-store");
    res.send(stored.bytes);
  } catch (error) {
    req.log.error({ certId, status: 500 }, "Error fetching certificate file");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ── Case Log & Conference photo files (private R2 object, 1 MB JPG/PNG/WebP) ──
const PHOTO_IMAGE_MAX_BYTES = 1024 * 1024;

function detectImageFileType(b: Buffer): { type: string; ext: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: "image/png", ext: "png" };
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

function sanitiseImageFileName(raw: unknown, fallbackBase: string, ext: string): string {
  let name = typeof raw === "string" ? raw : "";
  try { name = decodeURIComponent(name); } catch { /* keep the raw header value */ }
  name = name.split(/[\\/]/).pop() ?? "";
  name = name.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 120);
  return name || `${fallbackBase}.${ext}`;
}

function sendInlineStoredFile(res: any, bytes: Buffer, contentType: string, fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/[\\"]/g, "_");
  res.setHeader("Content-Type", contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.setHeader("Cache-Control", "no-store");
  res.send(bytes);
}

router.put("/:studentId/case-logs/:logId/file", requireAuth, express.raw({ type: () => true, limit: "2mb" }), async (req, res) => {
  const rawLogId = String(req.params.logId);
  const logId = parseInt(rawLogId, 10);
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const { features } = await getDepartmentFeatures(req.user!.departmentId!);
    if (features.hidePostings) {
      res.status(403).json({ message: "Postings are disabled for your department" });
      return;
    }
    if (features.caseLogPhotos !== true) {
      res.status(403).json({ message: "Case log photo uploads are not enabled for your department" });
      return;
    }
    if (!Number.isSafeInteger(logId) || logId <= 0) {
      res.status(404).json({ message: "Log not found" });
      return;
    }
    const guard = await studentEditGuard(req, res, caseLogsTable, logId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (guard.log!.deletedAt) { res.status(404).json({ message: "Log not found" }); return; }

    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) { res.status(400).json({ message: "No file received" }); return; }
    const detected = detectImageFileType(bytes);
    if (!detected) { res.status(415).json({ message: "Only JPG, PNG, or WebP images are accepted" }); return; }
    if (bytes.length > PHOTO_IMAGE_MAX_BYTES) { res.status(413).json({ message: "Image must be 1 MB or smaller" }); return; }

    const storage = getFileStorage();
    const key = newCaseLogPhotoKey();
    const previousKey: string | null = guard.log!.photoFileKey ?? null;
    await storage.put(key, bytes, detected.type);
    const removeNewObject = async () => {
      try { await storage.delete(key); } catch { req.log.error({ logId, status: 500 }, "Case log photo cleanup failed"); }
    };
    let updated;
    try {
      [updated] = await db.update(caseLogsTable).set({
        photoFileKey: key,
        photoFileType: detected.type,
        photoFileSize: bytes.length,
        photoFileName: sanitiseImageFileName(req.headers["x-file-name"], "case-photo", detected.ext),
      }).where(and(
        eq(caseLogsTable.id, logId),
        eq(caseLogsTable.studentId, studentId),
        isNull(caseLogsTable.deletedAt),
        eq(caseLogsTable.status, guard.log!.status),
        previousKey === null ? isNull(caseLogsTable.photoFileKey) : eq(caseLogsTable.photoFileKey, previousKey),
      )).returning();
    } catch (dbError) {
      await removeNewObject();
      throw dbError;
    }
    if (!updated) {
      await removeNewObject();
      res.status(409).json({ message: "This case log changed while uploading. Please try again." });
      return;
    }
    if (previousKey) {
      try { await storage.delete(previousKey); } catch { req.log.error({ logId, status: 500 }, "Previous case log photo delete failed"); }
    }
    res.json(withoutCasePhotoKey(redactPsychiatryShortCaseId(updated)));
  } catch {
    req.log.error({ logId: Number.isSafeInteger(logId) ? logId : undefined, status: 500 }, "Error uploading case log photo");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/:studentId/case-logs/:logId/file", requireAuth, async (req, res) => {
  const rawLogId = String(req.params.logId);
  const logId = parseInt(rawLogId, 10);
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (!Number.isSafeInteger(logId) || logId <= 0) {
      res.status(404).json({ message: "Case log photo not found" });
      return;
    }
    const [row] = await db.select({
      supervisorId: caseLogsTable.supervisorId,
      key: caseLogsTable.photoFileKey,
      type: caseLogsTable.photoFileType,
      name: caseLogsTable.photoFileName,
    }).from(caseLogsTable)
      .where(and(eq(caseLogsTable.id, logId), eq(caseLogsTable.studentId, studentId), isNull(caseLogsTable.deletedAt)))
      .limit(1);
    if (!row) { res.status(404).json({ message: "Case log photo not found" }); return; }

    const caller = req.user!;
    if (caller.role === "professor" && row.supervisorId !== caller.id) {
      res.status(403).json({ message: "Case log is outside your access scope" });
      return;
    }
    if (!row.key || !row.type) { res.status(404).json({ message: "Case log photo not found" }); return; }

    const stored = await getFileStorage().get(row.key);
    if (!stored) { res.status(404).json({ message: "Case log photo not found" }); return; }
    sendInlineStoredFile(res, stored.bytes, row.type, row.name ?? "case-photo");
  } catch {
    req.log.error({ logId: Number.isSafeInteger(logId) ? logId : undefined, status: 500 }, "Error fetching case log photo");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.put("/:studentId/conference-logs/:logId/file", requireAuth, express.raw({ type: () => true, limit: "2mb" }), async (req, res) => {
  const rawLogId = String(req.params.logId);
  const logId = parseInt(rawLogId, 10);
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const { features } = await getDepartmentFeatures(req.user!.departmentId!);
    if (features.hidePostings) {
      res.status(403).json({ message: "Postings are disabled for your department" });
      return;
    }
    if (features.conferencePhotos !== true) {
      res.status(403).json({ message: "Conference photo uploads are not enabled for your department" });
      return;
    }
    if (!Number.isSafeInteger(logId) || logId <= 0) {
      res.status(404).json({ message: "Log not found" });
      return;
    }
    const guard = await studentEditGuard(req, res, conferencesTable, logId, studentId, (log) => log.status === "pending");
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }

    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) { res.status(400).json({ message: "No file received" }); return; }
    const detected = detectImageFileType(bytes);
    if (!detected) { res.status(415).json({ message: "Only JPG, PNG, or WebP images are accepted" }); return; }
    if (bytes.length > PHOTO_IMAGE_MAX_BYTES) { res.status(413).json({ message: "Image must be 1 MB or smaller" }); return; }

    const storage = getFileStorage();
    const key = newConferenceFileKey();
    const previousKey: string | null = guard.log!.certificateFileKey ?? null;
    await storage.put(key, bytes, detected.type);
    const removeNewObject = async () => {
      try { await storage.delete(key); } catch { req.log.error({ logId, status: 500 }, "Conference photo cleanup failed"); }
    };
    let updated;
    try {
      [updated] = await db.update(conferencesTable).set({
        certificateFileKey: key,
        certificateFileType: detected.type,
        certificateFileSize: bytes.length,
        certificateFileName: sanitiseImageFileName(req.headers["x-file-name"], "conference-photo", detected.ext),
      }).where(and(
        eq(conferencesTable.id, logId),
        eq(conferencesTable.studentId, studentId),
        eq(conferencesTable.status, "pending"),
        previousKey === null ? isNull(conferencesTable.certificateFileKey) : eq(conferencesTable.certificateFileKey, previousKey),
      )).returning();
    } catch (dbError) {
      await removeNewObject();
      throw dbError;
    }
    if (!updated) {
      await removeNewObject();
      res.status(409).json({ message: "This conference log changed while uploading. Please try again." });
      return;
    }
    if (previousKey) {
      try { await storage.delete(previousKey); } catch { req.log.error({ logId, status: 500 }, "Previous conference photo delete failed"); }
    }
    res.json(withoutCertificateFileKey(updated));
  } catch {
    req.log.error({ logId: Number.isSafeInteger(logId) ? logId : undefined, status: 500 }, "Error uploading conference photo");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/:studentId/conference-logs/:logId/file", requireAuth, async (req, res) => {
  const rawLogId = String(req.params.logId);
  const logId = parseInt(rawLogId, 10);
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (!Number.isSafeInteger(logId) || logId <= 0) {
      res.status(404).json({ message: "Conference photo not found" });
      return;
    }
    const [row] = await db.select({
      supervisorId: conferencesTable.supervisorId,
      key: conferencesTable.certificateFileKey,
      type: conferencesTable.certificateFileType,
      name: conferencesTable.certificateFileName,
    }).from(conferencesTable)
      .where(and(eq(conferencesTable.id, logId), eq(conferencesTable.studentId, studentId)))
      .limit(1);
    if (!row) { res.status(404).json({ message: "Conference photo not found" }); return; }

    const caller = req.user!;
    if (caller.role === "professor" && row.supervisorId !== caller.id) {
      res.status(403).json({ message: "Conference log is outside your access scope" });
      return;
    }
    if (!row.key || !row.type) { res.status(404).json({ message: "Conference photo not found" }); return; }

    const stored = await getFileStorage().get(row.key);
    if (!stored) { res.status(404).json({ message: "Conference photo not found" }); return; }
    sendInlineStoredFile(res, stored.bytes, row.type, row.name ?? "conference-photo");
  } catch {
    req.log.error({ logId: Number.isSafeInteger(logId) ? logId : undefined, status: 500 }, "Error fetching conference photo");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ── Faculty Review Endpoints ──────────────────────────────────────────────────
// Professors and HODs can approve / reject postings, thesis milestones, and
// certifications for students in their department.
// Professors are additionally scoped to their mentee relationship (AGENTS.md §3, §4).

const reviewBody = z.object({
  status: z.enum(["verified", "rejected"]),
  remarks: z.string().max(4000).optional(),
}).strict();

// PATCH /:studentId/postings/:postingId/review
router.patch("/:studentId/postings/:postingId/review", requireAuth, requireRole(["professor", "hod"]),
  validate(reviewBody), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const postingId = parseInt(String(req.params.postingId), 10);
    if (isNaN(studentId) || isNaN(postingId)) { res.status(400).json({ message: "Invalid id" }); return; }
    const reviewer = req.user!;

    // Resolve the posting — confirm it exists and belongs to this student (§3)
    const [posting] = await db.select({ supervisorId: postingsTable.supervisorId, studentId: postingsTable.studentId })
      .from(postingsTable).where(and(eq(postingsTable.id, postingId), eq(postingsTable.studentId, studentId))).limit(1);
    if (!posting) { res.status(404).json({ message: "Posting not found" }); return; }

    // Professors may only review postings where they are the named supervisor (§3)
    if (reviewer.role === "professor" && posting.supervisorId !== reviewer.id) {
      res.status(403).json({ message: "Posting not assigned to you" }); return;
    }

    // Confirm student is in reviewer's department (§3, §4 — uses usersTable.departmentId)
    const [studentRow] = await db.select({ departmentId: usersTable.departmentId })
      .from(studentsTable).innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId)).limit(1);
    if (!studentRow || studentRow.departmentId !== reviewer.departmentId) {
      res.status(403).json({ message: "Posting not assigned to you" }); return;
    }

    const [updated] = await db.update(postingsTable)
      .set({ status: req.body.status, facultyRemarks: req.body.remarks ?? null })
      .where(and(eq(postingsTable.id, postingId), eq(postingsTable.status, "pending"))).returning();
      
    if (!updated) {
      res.status(400).json({ message: "This log has already been reviewed" });
      return;
    }
    res.json(updated);
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, postingId: req.params.postingId, status: 500 }, "Error reviewing posting");
    res.status(500).json({ message: "Internal server error" });
  }
});

type ThesisMilestoneKey = "protocolStatus" | "midTermStatus" | "finalSubmissionStatus";
type ThesisStatus = "pending" | "submitted" | "approved";

const THESIS_MILESTONES: readonly ThesisMilestoneKey[] = [
  "protocolStatus",
  "midTermStatus",
  "finalSubmissionStatus",
];

const ALLOWED_THESIS_TRANSITIONS: Record<ThesisStatus, readonly ThesisStatus[]> = {
  pending: ["submitted"],
  submitted: ["approved", "pending"],
  approved: ["pending"], // HOD only
};

// PATCH /:studentId/thesis/review
router.patch("/:studentId/thesis/review", requireAuth, requireRole(["professor", "hod"]),
  validate(z.object({
    protocolStatus: z.enum(["pending", "submitted", "approved"]).optional(),
    midTermStatus: z.enum(["pending", "submitted", "approved"]).optional(),
    finalSubmissionStatus: z.enum(["pending", "submitted", "approved"]).optional(),
    remarks: z.string().max(4000).optional(),
  }).strict()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (isNaN(studentId)) { res.status(400).json({ message: "Invalid studentId" }); return; }
    const reviewer = req.user!;

    // Resolve the thesis and current milestone statuses for transition & concurrency checks
    const [thesis] = await db.select({
      id: researchTable.id,
      guideId: researchTable.guideId,
      coGuideId: researchTable.coGuideId,
      protocolStatus: researchTable.protocolStatus,
      midTermStatus: researchTable.midTermStatus,
      finalSubmissionStatus: researchTable.finalSubmissionStatus,
      facultyRemarks: researchTable.facultyRemarks,
    }).from(researchTable).where(eq(researchTable.studentId, studentId)).limit(1);
    if (!thesis) { res.status(404).json({ message: "Thesis not found" }); return; }

    // Professors must be guide or co-guide (§3)
    if (reviewer.role === "professor" &&
        thesis.guideId !== reviewer.id && thesis.coGuideId !== reviewer.id) {
      res.status(403).json({ message: "You are not the guide for this thesis" }); return;
    }

    // Confirm student is in reviewer's department (§3, §4)
    const [studentRow] = await db.select({ departmentId: usersTable.departmentId })
      .from(studentsTable).innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId)).limit(1);
    if (!studentRow || studentRow.departmentId !== reviewer.departmentId) {
      res.status(403).json({ message: "You are not the guide for this thesis" }); return;
    }

    const { protocolStatus, midTermStatus, finalSubmissionStatus, remarks } = req.body as {
      protocolStatus?: ThesisStatus;
      midTermStatus?: ThesisStatus;
      finalSubmissionStatus?: ThesisStatus;
      remarks?: string;
    };
    const requestedStatuses: Record<ThesisMilestoneKey, ThesisStatus | undefined> = {
      protocolStatus,
      midTermStatus,
      finalSubmissionStatus,
    };

    // Evaluate every milestone before writing; permission errors (403) take precedence over 400.
    const changedMilestones: Array<{ milestone: ThesisMilestoneKey; from: ThesisStatus; to: ThesisStatus }> = [];
    let forbiddenMessage: string | null = null;
    let illegalMessage: string | null = null;

    for (const milestone of THESIS_MILESTONES) {
      const nextStatus = requestedStatuses[milestone];
      if (nextStatus === undefined) continue;
      const currentStatus = thesis[milestone];
      if (nextStatus === currentStatus) continue;

      if (!ALLOWED_THESIS_TRANSITIONS[currentStatus].includes(nextStatus)) {
        illegalMessage ??= `Cannot transition ${milestone} from ${currentStatus} to ${nextStatus}`;
        continue;
      }

      if (currentStatus === "approved" && nextStatus === "pending" && reviewer.role !== "hod") {
        forbiddenMessage ??= `Only the HOD can return ${milestone} from approved to pending`;
        continue;
      }

      changedMilestones.push({ milestone, from: currentStatus, to: nextStatus });
    }

    if (forbiddenMessage) { res.status(403).json({ message: forbiddenMessage }); return; }
    if (illegalMessage) { res.status(400).json({ message: illegalMessage }); return; }

    const updateSet: Record<string, unknown> = { updatedAt: new Date() };
    for (const { milestone, to } of changedMilestones) {
      updateSet[milestone] = to;
    }
    if (remarks !== undefined) updateSet.facultyRemarks = remarks ?? null;
    const remarksChanged = remarks !== undefined && (remarks ?? null) !== thesis.facultyRemarks;

    const updated = await db.transaction(async (tx) => {
      // Conditional on the statuses we read so a concurrent review returns 409.
      const [row] = await tx.update(researchTable).set(updateSet)
        .where(and(
          eq(researchTable.id, thesis.id),
          eq(researchTable.studentId, studentId),
          eq(researchTable.protocolStatus, thesis.protocolStatus),
          eq(researchTable.midTermStatus, thesis.midTermStatus),
          eq(researchTable.finalSubmissionStatus, thesis.finalSubmissionStatus),
        )).returning();
      if (!row) return null;

      if (changedMilestones.length > 0) {
        await tx.insert(auditTable).values(
          changedMilestones.map(({ milestone, from, to }) => ({
            tableName: "research",
            recordId: thesis.id,
            action: "UPDATE" as const,
            performedById: reviewer.id,
            beforeState: { milestone, status: from },
            afterState: { milestone, status: to, remarksChanged },
          }))
        );
      }
      return row;
    });

    if (!updated) {
      res.status(409).json({ message: "Thesis status changed while reviewing. Please try again." });
      return;
    }
    res.json({ data: updated });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error reviewing thesis");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Certification ids are UUIDs. Anything else cannot match a row, and would make Postgres throw.
const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// PATCH /:studentId/certifications/:certId/review
router.patch("/:studentId/certifications/:certId/review", requireAuth, requireRole(["professor", "hod"]),
  validate(reviewBody), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const certId = String(req.params.certId); // UUID
    if (isNaN(studentId)) { res.status(400).json({ message: "Invalid studentId" }); return; }
    if (!isUuid(certId)) { res.status(404).json({ message: "Certification not found" }); return; }
    const reviewer = req.user!;

    // Confirm certification belongs to this student (§3)
    const [cert] = await db.select({ id: certificationsTable.id })
      .from(certificationsTable)
      .where(and(eq(certificationsTable.id, certId), eq(certificationsTable.studentId, studentId))).limit(1);
    if (!cert) { res.status(404).json({ message: "Certification not found" }); return; }

    // Professors must have this student as a direct mentee (§3, §4)
    if (reviewer.role === "professor") {
      const [mentee] = await db.select({ id: studentsTable.id })
        .from(studentsTable)
        .where(and(eq(studentsTable.id, studentId), eq(studentsTable.mentorId, reviewer.id))).limit(1);
      if (!mentee) { res.status(403).json({ message: "Student is outside your access scope" }); return; }
    }

    // Confirm student is in reviewer's department (§3, §4)
    const [studentRow] = await db.select({ departmentId: usersTable.departmentId })
      .from(studentsTable).innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId)).limit(1);
    if (!studentRow || studentRow.departmentId !== reviewer.departmentId) {
      res.status(403).json({ message: "Student is outside your access scope" }); return;
    }

    const [updated] = await db.update(certificationsTable)
      .set({ status: req.body.status, facultyRemarks: req.body.remarks ?? null })
      .where(and(eq(certificationsTable.id, certId), eq(certificationsTable.status, "pending"))).returning();
      
    if (!updated) {
      res.status(400).json({ message: "This log has already been reviewed" });
      return;
    }
    res.json(withoutCertificateFileKey(updated));
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, certId: req.params.certId, status: 500 }, "Error reviewing certification");
    res.status(500).json({ message: "Internal server error" });
  }
});

// VOICE LOG EXTRACTION

const voiceLogRawParser = express.raw({ type: () => true, limit: "10mb" });
const parseVoiceLogAudio: express.RequestHandler = (req, res, next) => {
  voiceLogRawParser(req, res, (err) => {
    if (err) {
      if ((err as any).type === "entity.too.large" || (err as any).status === 413) {
        res.status(413).json({ message: "Audio recording exceeds the 10 MB limit." });
        return;
      }
      next(err);
      return;
    }
    next();
  });
};

// Mirrors the matching create route's department gate; a log type whose create route has
// no gate has none here either.
async function voiceLogTypeEnabled(logType: VoiceLogType, departmentId: number): Promise<boolean> {
  if (logType !== "clinical-work" && logType !== "posting") return true;
  const { features } = await getDepartmentFeatures(departmentId);
  return logType === "clinical-work" ? Boolean(features.clinicalWorks) : !features.hidePostings;
}

router.post("/:studentId/voice-log/extract", parseVoiceLogAudio, async (req, res) => {
  // Only ever a value from the enum, so it is safe to log.
  let logType: VoiceLogType | undefined;
  try {
    const requestedLogType = req.query.logType;
    if (requestedLogType === undefined || requestedLogType === "") {
      res.status(400).json({ message: "Missing logType" });
      return;
    }
    const parsedLogType = voiceLogTypeSchema.safeParse(requestedLogType);
    if (!parsedLogType.success) {
      res.status(404).json({ message: "Log type not found" });
      return;
    }
    logType = parsedLogType.data;

    // studentAccess already rejects non-students on POST; ownership stays with it.
    if (req.user!.role !== "student") {
      res.status(403).json({ message: "Only the student can modify their records" });
      return;
    }
    if (!(await voiceLogTypeEnabled(logType, req.user!.departmentId!))) {
      res.status(404).json({ message: "Log type not found" });
      return;
    }

    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length < VOICE_LOG_MIN_BYTES) {
      res.status(400).json({ message: "Audio recording is too small or missing." });
      return;
    }
    if (bytes.length > VOICE_LOG_MAX_BYTES) {
      res.status(413).json({ message: "Audio recording exceeds the 10 MB limit." });
      return;
    }
    const detected = detectAudioFileType(bytes);
    if (!detected) {
      res.status(400).json({ message: "Unsupported audio format. Supported formats: WebM, MP4/M4A, OGG, WAV." });
      return;
    }

    try {
      checkVoiceLogLimit(String(req.user!.id));
    } catch (limitErr: any) {
      if (limitErr instanceof VoiceLogError && limitErr.code === "VOICE_LOG_LIMIT_REACHED") {
        res.status(429).json({ message: "Voice log rate limit reached. Please try again later." });
        return;
      }
      if (limitErr instanceof VoiceLogError && limitErr.code === "VOICE_LOG_GLOBAL_LIMIT_REACHED") {
        res.status(429).json({ message: "Mochi write has reached today's limit. Please type this entry or try again tomorrow." });
        return;
      }
      throw limitErr;
    }

    const departmentContext = await loadVoiceLogDepartmentContext(req.user!.departmentId!);
    const result = await extractVoiceLog({
      bytes,
      logType,
      departmentContext,
    });
    res.status(200).json(result);
  } catch (err: any) {
    if (err instanceof VoiceLogError) {
      if (err.code === "VOICE_LOG_UNAVAILABLE") {
        res.status(503).json({ message: "Voice logging service is currently unavailable." });
        return;
      }
      if (err.code === "VOICE_LOG_INVALID_OUTPUT") {
        res.status(502).json({ message: "Failed to parse structured output from voice model." });
        return;
      }
      if (err.code === "VOICE_LOG_INVALID_AUDIO") {
        res.status(400).json({ message: "Invalid audio format." });
        return;
      }
      if (err.code === "VOICE_LOG_TOO_LARGE") {
        res.status(413).json({ message: "Audio recording exceeds the 10 MB limit." });
        return;
      }
      if (err.code === "VOICE_LOG_LIMIT_REACHED") {
        res.status(429).json({ message: "Voice log rate limit reached. Please try again later." });
        return;
      }
    }
    // AGENTS.md §8: Never log audio bytes, transcripts, or patient text
    req.log.error({ status: 500, logType }, "Error extracting voice log");
    res.status(500).json({ message: "Internal server error" });
  }
});

// POST LOGS

const optionalText = z.string().max(8000).optional();
const customFieldsInputSchema = z.record(procedureFieldIdSchema, z.string().max(8000).nullable()).refine(
  (obj) => Object.keys(obj).length <= 40,
  "Too many custom fields",
).optional();
const caseCustomFieldsInputSchema = z
  .record(z.string().max(4000).nullable())
  .refine((val) => Object.keys(val).length <= 40, "At most 40 custom fields are allowed")
  .optional();

const idempotencyKeySchema = z.string().uuid();

function parseIdempotencyKeyHeader(req: Request): string | null | undefined {
  const raw = req.get("Idempotency-Key");
  if (raw === undefined) return undefined;
  const parsed = idempotencyKeySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function isIdempotencyUniqueViolation(error: unknown, indexName: string): boolean {
  if (typeof error !== "object" || error === null) return false;
  const direct = error as { code?: unknown; constraint?: unknown; cause?: unknown };
  const cause = typeof direct.cause === "object" && direct.cause !== null
    ? (direct.cause as { code?: unknown; constraint?: unknown })
    : undefined;
  const code = typeof direct.code === "string"
    ? direct.code
    : typeof cause?.code === "string"
      ? cause.code
      : undefined;
  if (code !== "23505") return false;
  const constraint = typeof direct.constraint === "string"
    ? direct.constraint
    : typeof cause?.constraint === "string"
      ? cause.constraint
      : undefined;
  return constraint === undefined || constraint === indexName;
}

router.post("/:studentId/case-logs", requireResidentWriteAccess, validate(z.object({ supervisorId: idSchema, date: dateSchema, patientAge: nameSchema,
  patientGender: z.enum(["male", "female", "other"]), diagnosisFinal: z.string().trim().min(1).max(8000),
  patientUhid: optionalText, chiefComplaints: optionalText, diagnosisProvisional: optionalText, history: optionalText,
  examination: optionalText, investigations: optionalText, differentialDiagnosis: optionalText, managementPlan: optionalText,
  outcome: optionalText, learningPoints: optionalText, category: optionalText,
  customFields: caseCustomFieldsInputSchema, psychiatryShortCase: psychiatryShortCaseSchema.optional() }).strict()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const idempotencyKey = parseIdempotencyKeyHeader(req);
    if (idempotencyKey === null) {
      res.status(400).json({ message: "Invalid Idempotency-Key" });
      return;
    }
    const findExistingCaseLog = async (key: string) => {
      const [row] = await db.select().from(caseLogsTable)
        .where(and(eq(caseLogsTable.studentId, studentId), eq(caseLogsTable.clientRequestId, key)))
        .limit(1);
      return row;
    };
    if (idempotencyKey) {
      const existing = await findExistingCaseLog(idempotencyKey);
      if (existing) {
        res.setHeader("Idempotent-Replayed", "true");
        res.status(200).json(withoutCasePhotoKey(redactPsychiatryShortCaseId(existing)));
        return;
      }
    }
    const { supervisorId, date, patientAge, patientGender, diagnosisFinal } = req.body;
    const supervisorIdNum = parseInt(supervisorId, 10);
    if (!(await validateSupervisor(supervisorIdNum, req.user!.departmentId!))) {
      res.status(400).json({ message: "Invalid supervisorId" });
      return;
    }

    const { caseLogFields, features } = await getDepartmentFeatures(req.user!.departmentId!);
    const isShortCase = Boolean(req.body.psychiatryShortCase);
    if (isShortCase && features.psychiatryWorkspace !== true) {
      res.status(403).json({ message: "Short cases are unavailable for your department" }); return;
    }
    if (isShortCase && req.body.category !== SHORT_CASE_CATEGORY) {
      res.status(400).json({ message: "Short-case details and category must be submitted together" }); return;
    }
    if (isShortCase && (req.body.patientUhid || !/^\d+$/.test(patientAge))) {
      res.status(400).json({ message: "Short cases require a whole-number age and do not accept a patient ID" }); return;
    }
    const shortCase = isShortCase ? psychiatryShortCaseValues(req.body.psychiatryShortCase) : undefined;
    let effectiveSupervisorId = supervisorIdNum;
    let shortCaseCustomFields: Record<string, string> | undefined;
    if (shortCase) {
      const customFields: Record<string, string> = { ...shortCase.customFields };
      if (req.body.psychiatryShortCase.unit) {
        const [consultant] = await db
          .select({ fullName: usersTable.fullName })
          .from(usersTable)
          .where(and(eq(usersTable.id, supervisorIdNum), eq(usersTable.departmentId, req.user!.departmentId!)))
          .limit(1);
        const chiefId = await resolveUnitChief(req.user!.departmentId!, req.body.psychiatryShortCase.unit);
        if (!chiefId) {
          res.status(409).json({ message: noUnitChiefMessage(req.body.psychiatryShortCase.unit) });
          return;
        }
        effectiveSupervisorId = chiefId;
        customFields.psychiatryConsultantId = String(supervisorIdNum);
        if (consultant) {
          customFields.psychiatryConsultantName = consultant.fullName;
        }
      }
      shortCaseCustomFields = customFields;
    }
    const defs = caseLogFields ?? [];
    const rawCustomFields = req.body.customFields ?? {};
    const customFieldError = !shortCase && validateLogCustomFieldValues(defs, rawCustomFields);
    if (customFieldError) {
      res.status(400).json({ message: customFieldError });
      return;
    }
    const normalizedCustomFields = normalizeLogCustomFieldValues(defs, rawCustomFields);
    
    try {
      const [inserted] = await db.insert(caseLogsTable).values({
        studentId, supervisorId: effectiveSupervisorId, date, patientAge, patientGender, 
        diagnosisFinal: shortCase?.diagnosisFinal ?? diagnosisFinal,
        patientUhid: req.body.patientUhid,
        chiefComplaints: req.body.chiefComplaints,
        diagnosisProvisional: req.body.diagnosisProvisional,
        category: req.body.category,
        history: req.body.history, 
        examination: req.body.examination, investigations: req.body.investigations, 
        differentialDiagnosis: req.body.differentialDiagnosis, managementPlan: req.body.managementPlan, 
        outcome: req.body.outcome, learningPoints: req.body.learningPoints,
        customFields: shortCaseCustomFields ?? normalizedCustomFields,
        status: "pending",
        clientRequestId: idempotencyKey ?? null,
      }).returning();
      void notifyReviewQueue(effectiveSupervisorId);
      res.status(201).json(withoutCasePhotoKey(redactPsychiatryShortCaseId(inserted)));
    } catch (insertError) {
      if (idempotencyKey && isIdempotencyUniqueViolation(insertError, "case_logs_student_client_request_uidx")) {
        const existing = await findExistingCaseLog(idempotencyKey);
        if (existing) {
          res.setHeader("Idempotent-Replayed", "true");
          res.status(200).json(withoutCasePhotoKey(redactPsychiatryShortCaseId(existing)));
          return;
        }
      }
      throw insertError;
    }
  } catch {
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/:studentId/procedure-logs", requireResidentWriteAccess, validate(z.object({
  supervisorId: idSchema,
  procedureGroup: nameSchema.optional(),
  procedureName: nameSchema,
  date: dateSchema,
  patientUhid: z.string().trim().max(8000).nullable().optional(),
  patientAge: z.string().trim().max(8000).nullable().optional(),
  competencyLevel: z.string().trim().max(8000).nullable().optional(),
  diagnosis: z.string().max(8000).nullable().optional(),
  sex: z.string().max(8000).nullable().optional(),
  setting: z.string().trim().max(8000).nullable().optional(),
  outcome: z.string().trim().max(2000).nullable().optional(),
  complications: z.string().trim().max(2000).nullable().optional(),
  customFields: customFieldsInputSchema,
}).strict()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const idempotencyKey = parseIdempotencyKeyHeader(req);
    if (idempotencyKey === null) {
      res.status(400).json({ message: "Invalid Idempotency-Key" });
      return;
    }
    const findExistingProcedureLog = async (key: string) => {
      const [row] = await db.select().from(procedureLogsTable)
        .where(and(eq(procedureLogsTable.studentId, studentId), eq(procedureLogsTable.clientRequestId, key)))
        .limit(1);
      return row;
    };
    if (idempotencyKey) {
      const existing = await findExistingProcedureLog(idempotencyKey);
      if (existing) {
        res.setHeader("Idempotent-Replayed", "true");
        res.status(200).json(existing);
        return;
      }
    }
    const { supervisorId, procedureGroup, procedureName, date } = req.body;
    const supervisorIdNum = parseInt(supervisorId, 10);
    if (!(await validateSupervisor(supervisorIdNum, req.user!.departmentId!))) {
      res.status(400).json({ message: "Invalid supervisorId" });
      return;
    }

    // Free-text procedures are typed in, not chosen from the department's procedure types.
    // Departments with freeTextProcedureGroups still classify free-text entries under configured groups.
    const { configSourceId, features: enabledFeatures, procedureLogFields } = await getDepartmentFeatures(req.user!.departmentId!);
    if ((req.body.outcome !== undefined || req.body.complications !== undefined) && !enabledFeatures.extendedLogbookFields) {
      res.status(403).json({ message: "Extended procedure fields are not enabled for your department" });
      return;
    }
    const freeTextProcedures = !!enabledFeatures.freeTextProcedures;
    const freeTextProcedureGroups = freeTextProcedures && !!enabledFeatures.freeTextProcedureGroups;
    const finalProcedureGroup = freeTextProcedures && !freeTextProcedureGroups ? "N/A" : procedureGroup;
    let requiredLogFields: string[] = [];
    let procedureTypeId: number | null = null;

    if (freeTextProcedureGroups) {
      if (!finalProcedureGroup || finalProcedureGroup === "N/A") {
        res.status(400).json({ message: "Select a procedure group from your department" });
        return;
      }
      const [groupOption] = await db.select({ id: procedureTypesTable.id }).from(procedureTypesTable).where(and(
        eq(procedureTypesTable.departmentId, configSourceId), eq(procedureTypesTable.group, finalProcedureGroup))).limit(1);
      if (!groupOption) {
        res.status(400).json({ message: "Select a procedure group from your department" });
        return;
      }
    } else if (!freeTextProcedures) {
      const options = await db.select({ id: procedureTypesTable.id, requiredLogFields: procedureTypesTable.requiredLogFields }).from(procedureTypesTable).where(and(
        eq(procedureTypesTable.departmentId, configSourceId), eq(procedureTypesTable.name, procedureName), eq(procedureTypesTable.group, finalProcedureGroup))).limit(2);
      const [option] = options;
      if (!option) { res.status(400).json({ message: "Select a procedure from your department" }); return; }
      requiredLogFields = option.requiredLogFields;
      if ((await departmentPolicy(configSourceId)).policy) {
        if (options.length !== 1) { res.status(409).json({ message: "Procedure catalogue contains duplicate entries" }); return; }
        procedureTypeId = option.id;
      }
    }

    const dynamicEnabled = !!enabledFeatures.dynamicProcedureFields;
    let finalPatientUhid: string;
    let finalPatientAge: string;
    let finalCompetencyLevel: string;
    let finalDiagnosis: string | null;
    let finalSex: string | null;
    let finalSetting: string | null;
    let finalCustomFields: Record<string, string> = {};

    if (!dynamicEnabled) {
      if (req.body.customFields && Object.keys(req.body.customFields).length > 0) {
        res.status(400).json({ message: "Custom procedure fields are not enabled for your department" });
        return;
      }
      const patientUhid = typeof req.body.patientUhid === "string" ? req.body.patientUhid.trim() : "";
      const patientAge = typeof req.body.patientAge === "string" ? req.body.patientAge.trim() : "";
      const competencyLevel = typeof req.body.competencyLevel === "string" ? req.body.competencyLevel.trim() : "";
      if (!patientUhid || patientUhid.length > 160 || !patientAge || patientAge.length > 160 || !competencyLevel || competencyLevel.length > 160) {
        res.status(400).json({ message: "patientUhid, patientAge, and competencyLevel are required" });
        return;
      }
      if (req.body.setting !== undefined && req.body.setting !== null
        && !(PROCEDURE_SETTINGS as readonly string[]).includes(req.body.setting)) {
        res.status(400).json({ message: "Select a valid setting for this procedure" });
        return;
      }

      const requiredError = validateProcedureLogFields(requiredLogFields, req.body, enabledFeatures.procedureClinicalDetails ? PROCEDURE_ROLE_CODES : undefined);
      if (requiredError) { res.status(400).json({ message: requiredError }); return; }
      const roleRequired = requiredLogFields.includes("competencyLevel");

      if (enabledFeatures.procedureExperience || roleRequired) {
        if (competencyLevel !== "N/A" || roleRequired || !enabledFeatures.procedureClinicalDetails) {
          const [compLevel] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
            eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "competency_level"), eq(departmentCatalogTable.value, competencyLevel))).limit(1);
          if (!compLevel) { res.status(400).json({ message: "Invalid competency level for your department" }); return; }
        }
      } else {
        if (competencyLevel !== "N/A") {
          res.status(400).json({ message: "Competency level is not enabled for your department" });
          return;
        }
      }

      finalPatientUhid = patientUhid;
      finalPatientAge = patientAge;
      finalCompetencyLevel = competencyLevel;
      finalDiagnosis = req.body.diagnosis ?? null;
      finalSex = req.body.sex ?? null;
      finalSetting = req.body.setting || null;
    } else {
      const activeFields = resolveProcedureFieldDefinitions(procedureLogFields, true);
      const roleField = activeFields.find((field) => field.id === "competencyLevel");
      const rawCompetency = typeof req.body.competencyLevel === "string" ? req.body.competencyLevel.trim() : "";
      if (!roleField && rawCompetency && rawCompetency.toUpperCase() !== "N/A") {
        res.status(400).json({ message: "Competency level is not enabled for your department" });
        return;
      }

      const requiredError = validateDynamicProcedureLogFields({
        requiredFields: requiredLogFields,
        fields: activeFields,
        entry: req.body,
      });
      if (requiredError) { res.status(400).json({ message: requiredError }); return; }

      const cleanOrNa = (val: unknown) => {
        if (typeof val !== "string") return "N/A";
        const trimmed = val.trim();
        return trimmed || "N/A";
      };
      const cleanOrNull = (val: unknown) => {
        if (typeof val !== "string") return null;
        const trimmed = val.trim();
        if (!trimmed || trimmed.toUpperCase() === "N/A") return null;
        return trimmed;
      };

      finalPatientUhid = cleanOrNa(req.body.patientUhid);
      finalPatientAge = cleanOrNa(req.body.patientAge);
      finalCompetencyLevel = roleField ? cleanOrNa(req.body.competencyLevel) : "N/A";
      finalDiagnosis = cleanOrNull(req.body.diagnosis);
      finalSex = cleanOrNull(req.body.sex);
      finalSetting = cleanOrNull(req.body.setting);

      const customFieldIds = new Set(activeFields.filter((f) => !isBuiltInProcedureField(f.id)).map((f) => f.id));
      finalCustomFields = normalizeCustomProcedureFieldValues(req.body.customFields, customFieldIds);
    }

    try {
      const [inserted] = await db.insert(procedureLogsTable).values({
        studentId,
        supervisorId: supervisorIdNum,
        procedureGroup: finalProcedureGroup,
        procedureTypeId,
        procedureName,
        date,
        patientUhid: finalPatientUhid,
        patientAge: finalPatientAge,
        competencyLevel: finalCompetencyLevel,
        diagnosis: finalDiagnosis,
        sex: finalSex,
        setting: finalSetting,
        outcome: req.body.outcome ?? null,
        complications: req.body.complications ?? null,
        customFields: finalCustomFields,
        status: "pending",
        clientRequestId: idempotencyKey ?? null,
      }).returning();
      void notifyReviewQueue(supervisorIdNum);
      res.status(201).json(inserted);
    } catch (insertError) {
      if (idempotencyKey && isIdempotencyUniqueViolation(insertError, "procedure_logs_student_client_request_uidx")) {
        const existing = await findExistingProcedureLog(idempotencyKey);
        if (existing) {
          res.setHeader("Idempotent-Replayed", "true");
          res.status(200).json(existing);
          return;
        }
      }
      throw insertError;
    }
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/:studentId/academic-logs", requireResidentWriteAccess, validate(z.object({ supervisorId: idSchema, activityType: nameSchema,
  topic: z.string().trim().min(1).max(4000), date: dateSchema, presenter: optionalText,
  presentationType: z.string().max(160).nullable().optional(),
  description: z.string().max(20000).optional() }).strict()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const { supervisorId, activityType, topic, date, presenter, presentationType, description } = req.body;
    const supervisorIdNum = parseInt(supervisorId, 10);
    if (!(await validateSupervisor(supervisorIdNum, req.user!.departmentId!))) {
      res.status(400).json({ message: "Invalid supervisorId" });
      return;
    }

    const configSourceId = await resolveConfigDepartmentId(req.user!.departmentId!);
    const logbook = await getAcademicLogbook(configSourceId);
    const section = logbook?.sections.find((item) => item.value === activityType);
    const [option] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
      eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "academic"), eq(departmentCatalogTable.value, activityType))).limit(1);
    if (!option && !section) { res.status(400).json({ message: "Select an academic activity from your department" }); return; }
    if (section?.archived) { res.status(400).json({ message: "This logbook section is archived" }); return; }
    if (section) {
      const error = validateAcademicRecord(section, description, date, presentationType);
      if (error) { res.status(400).json({ message: error }); return; }
    }
    const record = readAcademicRecord(description);
    const [inserted] = await db.insert(academicLogsTable).values({
      studentId, supervisorId: supervisorIdNum, activityType, presentationType,
      description: record ? writeAcademicRecord(record.trainingYear, record.values, record.notes, section) : description,
      topic, date, presenter: req.body.presenter, status: "pending"
    }).returning();
    void notifyReviewQueue(supervisorIdNum);
    res.status(201).json(inserted);
  } catch (error) {
    // Never the error object: a failed insert's message carries every bound parameter,
    // including the topic and description (AGENTS.md sec 8).
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error creating academic log");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/:studentId/conference-logs", requireResidentWriteAccess, validate(z.object({ supervisorId: idSchema.optional().nullable(), conferenceName: nameSchema,
  conferenceType: z.enum(["conference", "cme", "workshop"]).default("conference"), level: optionalText.nullable(), category: optionalText.nullable(),
  role: z.enum(["attended", "presented"]), date: dateOrRangeSchema, location: optionalText.nullable(),
  certificateUrl: optionalText.nullable(),
  paperTitle: z.string().trim().max(400).nullable().optional(),
  journalName: z.string().trim().max(300).nullable().optional(),
  publicationYear: z.number().int().min(1950).max(2100).nullable().optional(),
  doi: z.string().trim().max(200).nullable().optional(),
  authorshipPosition: z.string().trim().max(80).nullable().optional() }).strict()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const { supervisorId, conferenceName, conferenceType, role, date, level, category, location, certificateUrl,
      paperTitle, journalName, publicationYear, doi, authorshipPosition } = req.body;
    if (paperTitle !== undefined || journalName !== undefined || publicationYear !== undefined || doi !== undefined || authorshipPosition !== undefined) {
      const { features } = await getDepartmentFeatures(req.user!.departmentId!);
      if (!features.extendedLogbookFields) {
        res.status(403).json({ message: "Extended publication fields are not enabled for your department" });
        return;
      }
    }
    
    let supervisorIdNum = null;
    if (supervisorId) {
      supervisorIdNum = parseInt(supervisorId, 10);
      if (!(await validateSupervisor(supervisorIdNum, req.user!.departmentId!))) {
        res.status(400).json({ message: "Invalid supervisorId" });
        return;
      }
    }

    const [inserted] = await db.insert(conferencesTable).values({
      studentId, supervisorId: supervisorIdNum, conferenceName, conferenceType, role, date, level, category, location, certificateUrl,
      paperTitle: paperTitle ?? null, journalName: journalName ?? null, publicationYear: publicationYear ?? null,
      doi: doi ?? null, authorshipPosition: authorshipPosition ?? null, status: "pending"
    }).returning();
    if (supervisorIdNum !== null) void notifyReviewQueue(supervisorIdNum);
    res.status(201).json(withoutCertificateFileKey(inserted));
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

// DELETE Case Log
router.delete("/:studentId/case-logs/:logId", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const caller = req.user!;

    if (caller.role !== "student") {
      res.status(403).json({ message: "Only students can delete their own logs" });
      return;
    }
    
    const [ownProfile] = await db.select({ id: studentsTable.id }).from(studentsTable).where(eq(studentsTable.userId, caller.id));
    if (!ownProfile || ownProfile.id !== studentId) {
      res.status(403).json({ message: "Forbidden: you can only delete your own logs" });
      return;
    }

    const [log] = await db.select().from(caseLogsTable).where(and(eq(caseLogsTable.id, logId), eq(caseLogsTable.studentId, studentId)));
    if (!log) {
      res.status(404).json({ message: "Log not found" });
      return;
    }

    if (rejectExpiredResidentWrite(req, res)) return;

    if (log.status !== "pending") {
      res.status(400).json({ message: "Only pending logs can be deleted" });
      return;
    }

    await db.update(caseLogsTable).set({ deletedAt: new Date() }).where(eq(caseLogsTable.id, logId));
    res.json({ message: "Log deleted successfully" });
  } catch (error) {
    req.log.error({ logId: req.params.logId, status: 500 }, "Error deleting case log");
    res.status(500).json({ message: "Internal server error" });
  }
});

// DELETE Procedure Log
router.delete("/:studentId/procedure-logs/:logId", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const caller = req.user!;

    if (caller.role !== "student") {
      res.status(403).json({ message: "Only students can delete their own logs" });
      return;
    }
    
    const [ownProfile] = await db.select({ id: studentsTable.id }).from(studentsTable).where(eq(studentsTable.userId, caller.id));
    if (!ownProfile || ownProfile.id !== studentId) {
      res.status(403).json({ message: "Forbidden: you can only delete your own logs" });
      return;
    }

    const [log] = await db.select().from(procedureLogsTable).where(and(eq(procedureLogsTable.id, logId), eq(procedureLogsTable.studentId, studentId)));
    if (!log) {
      res.status(404).json({ message: "Log not found" });
      return;
    }

    if (rejectExpiredResidentWrite(req, res)) return;

    if (log.status !== "pending") {
      res.status(400).json({ message: "Only pending logs can be deleted" });
      return;
    }

    await db.update(procedureLogsTable).set({ deletedAt: new Date() }).where(eq(procedureLogsTable.id, logId));
    res.json({ message: "Log deleted successfully" });
  } catch (error) {
    req.log.error({ logId: req.params.logId, status: 500 }, "Error deleting procedure log");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ==========================================
// EDIT (PATCH) ROUTES FOR STUDENT LOGS
// ==========================================

const isPendingOrRejected = (log: any) => log.status === "pending" || log.status === "rejected";
const studentEditGuard = async (req: any, res: any, table: any, logId: any, studentId: number, editable = isPendingOrRejected) => {
  const caller = req.user!;
  if (caller.role !== "student") return { error: 403, message: "Only students can edit logs" };
  const [ownProfile] = await db.select({ id: studentsTable.id }).from(studentsTable).where(eq(studentsTable.userId, caller.id));
  if (!ownProfile || ownProfile.id !== studentId) return { error: 403, message: "Forbidden: you can only edit your own logs" };
  
  const [log] = await db.select().from(table).where(and(eq(table.id, logId), eq(table.studentId, studentId)));
  if (!log) return { error: 404, message: "Log not found" };
  if (!editable(log)) return { error: 400, message: "Only pending or rejected logs can be edited" };
  
  return { error: null, log, caller };
};

// ==========================================
// CLINICAL WORKS (department flag: clinicalWorks)
// ==========================================

// Category must be in the department's catalog. A sub-type is required exactly when the HOD
// has defined sub-types for that category, and must then belong to it.
async function checkClinicalWorkCategory(configSourceId: number, category: string, subType: string | null | undefined) {
  const [option] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
    eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "clinical_work_category"),
    eq(departmentCatalogTable.value, category))).limit(1);
  if (!option) return "Select a clinical work category from your department";
  const subTypes = await db.select({ value: departmentCatalogTable.value }).from(departmentCatalogTable).where(and(
    eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "clinical_work_subtype"),
    eq(departmentCatalogTable.parentValue, category)));
  if (subTypes.length === 0) return subType ? "This category has no sub-types" : null;
  if (!subType) return "Select a sub-type for this category";
  return subTypes.some((row) => row.value === subType) ? null : "Select a sub-type that belongs to this category";
}

const clinicalWorkBody = z.object({
  supervisorId: idSchema,
  date: dateSchema,
  category: nameSchema,
  subType: z.string().trim().min(1).max(160).nullable().optional(),
  patientAge: nameSchema,
  patientSex: z.enum(["male", "female", "other"]),
  caseNumber: nameSchema,
  // Radiology-specific optional fields (other departments send null/undefined)
  organSystem: z.string().trim().min(1).max(160).nullable().optional(),
  clinicalFindings: z.string().trim().min(1).max(5000).nullable().optional(),
  competency: z.string().trim().min(1).max(160).nullable().optional(),
}).strict();

// Validates that organSystem and competency are in the department's catalog when present.
async function checkRadiologyFields(
  configSourceId: number,
  organSystem: string | null | undefined,
  competency: string | null | undefined
): Promise<string | null> {
  if (organSystem) {
    const options = await db.select({ value: departmentCatalogTable.value }).from(departmentCatalogTable)
      .where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "organ_system_option")));
    if (options.length > 0 && !options.some((r: any) => r.value === organSystem)) {
      return "Select a valid organ system from the list";
    }
  }
  if (competency) {
    const options = await db.select({ value: departmentCatalogTable.value }).from(departmentCatalogTable)
      .where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "competency_level")));
    if (options.length > 0 && !options.some((r: any) => r.value === competency)) {
      return "Select a valid competency level from the list";
    }
  }
  return null;
}

router.post("/:studentId/clinical-works", requireResidentWriteAccess, validate(clinicalWorkBody), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;
    const [ownProfile] = await db.select({ id: studentsTable.id }).from(studentsTable).where(eq(studentsTable.userId, caller.id));
    if (caller.role !== "student" || !ownProfile || ownProfile.id !== studentId) {
      res.status(403).json({ message: "Forbidden: you can only add your own logs" }); return;
    }
    const { configSourceId, features } = await getDepartmentFeatures(caller.departmentId!);
    if (!features.clinicalWorks) { res.status(403).json({ message: "Clinical work is not enabled for your department" }); return; }
    const { supervisorId, date, category, subType, patientAge, patientSex, caseNumber, organSystem, clinicalFindings, competency } = req.body;
    if (!(await validateSupervisor(supervisorId, caller.departmentId!))) {
      res.status(400).json({ message: "Invalid supervisorId" }); return;
    }
    const categoryError = await checkClinicalWorkCategory(configSourceId, category, subType);
    if (categoryError) { res.status(400).json({ message: categoryError }); return; }
    const [competencyCount] = await db.select({ cnt: count() }).from(departmentCatalogTable).where(and(eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "competency_level")));
      if (Number(competencyCount?.cnt ?? 0) > 0 && !competency) { res.status(400).json({ message: "Competency level is required for this department" }); return; }
      const radiologyError = await checkRadiologyFields(configSourceId, organSystem, competency);
    if (radiologyError) { res.status(400).json({ message: radiologyError }); return; }
    const [inserted] = await db.insert(clinicalWorkLogsTable).values({
      studentId, supervisorId, date, category, subType: subType || null, patientAge, patientSex, caseNumber,
      organSystem: organSystem || null, clinicalFindings: clinicalFindings ? clinicalFindings.trim() : null,
      competency: competency || null, status: "pending",
    }).returning();
    void notifyReviewQueue(supervisorId);
    res.status(201).json(inserted);
  } catch (error: any) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error creating clinical work log");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/:studentId/clinical-works/:logId", requireAuth, validate(clinicalWorkBody.partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const caller = req.user!;
    if (caller.role !== "student") { res.status(403).json({ message: "Only students can edit logs" }); return; }
    const [ownProfile] = await db.select({ id: studentsTable.id }).from(studentsTable).where(eq(studentsTable.userId, caller.id));
    if (!ownProfile || ownProfile.id !== studentId) { res.status(403).json({ message: "Forbidden: you can only edit your own logs" }); return; }
    if (!Number.isSafeInteger(logId) || logId <= 0) { res.status(404).json({ message: "Log not found" }); return; }
    const [log] = await db.select().from(clinicalWorkLogsTable).where(and(eq(clinicalWorkLogsTable.id, logId),
      eq(clinicalWorkLogsTable.studentId, studentId), isNull(clinicalWorkLogsTable.deletedAt))).limit(1);
    if (!log) { res.status(404).json({ message: "Log not found" }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    if (log.status !== "pending" && log.status !== "rejected") {
      res.status(400).json({ message: "Only pending or rejected logs can be edited" }); return;
    }
    const { configSourceId, features } = await getDepartmentFeatures(caller.departmentId!);
    if (!features.clinicalWorks) { res.status(403).json({ message: "Clinical work is not enabled for your department" }); return; }
    if (req.body.supervisorId !== undefined && !(await validateSupervisor(req.body.supervisorId, caller.departmentId!))) {
      res.status(400).json({ message: "Invalid supervisorId" }); return;
    }
    if (req.body.category !== undefined || req.body.subType !== undefined) {
      const category = req.body.category ?? log.category;
      const subType = req.body.subType !== undefined ? req.body.subType : (req.body.category !== undefined ? null : log.subType);
      const categoryError = await checkClinicalWorkCategory(configSourceId, category, subType);
      if (categoryError) { res.status(400).json({ message: categoryError }); return; }
      req.body.subType = subType || null;
    }
    if (req.body.organSystem !== undefined || req.body.competency !== undefined) {
      const radiologyError = await checkRadiologyFields(configSourceId, req.body.organSystem, req.body.competency);
      if (radiologyError) { res.status(400).json({ message: radiologyError }); return; }
    }
    if (req.body.clinicalFindings !== undefined && req.body.clinicalFindings !== null) {
      req.body.clinicalFindings = req.body.clinicalFindings.trim();
    }
    const [updated] = await db.update(clinicalWorkLogsTable)
      .set({ ...req.body, status: "pending", facultyRemarks: null, reviewedBy: null, reviewedAt: null })
      .where(and(eq(clinicalWorkLogsTable.id, logId), eq(clinicalWorkLogsTable.studentId, studentId), isNull(clinicalWorkLogsTable.deletedAt)))
      .returning();
    if (!updated) { res.status(404).json({ message: "Log not found" }); return; }
    res.json(updated);
  } catch (error) {
    req.log.error({ logId: req.params.logId, status: 500 }, "Error updating clinical work log");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/:studentId/clinical-works/:logId", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const caller = req.user!;
    if (caller.role !== "student") { res.status(403).json({ message: "Only students can delete their own logs" }); return; }
    const [ownProfile] = await db.select({ id: studentsTable.id }).from(studentsTable).where(eq(studentsTable.userId, caller.id));
    if (!ownProfile || ownProfile.id !== studentId) { res.status(403).json({ message: "Forbidden: you can only delete your own logs" }); return; }
    if (!Number.isSafeInteger(logId) || logId <= 0) { res.status(404).json({ message: "Log not found" }); return; }
    const [log] = await db.select({ status: clinicalWorkLogsTable.status }).from(clinicalWorkLogsTable).where(and(
      eq(clinicalWorkLogsTable.id, logId), eq(clinicalWorkLogsTable.studentId, studentId), isNull(clinicalWorkLogsTable.deletedAt))).limit(1);
    if (!log) { res.status(404).json({ message: "Log not found" }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    if (log.status !== "pending") { res.status(400).json({ message: "Only pending logs can be deleted" }); return; }
    await db.update(clinicalWorkLogsTable).set({ deletedAt: new Date() }).where(eq(clinicalWorkLogsTable.id, logId));
    res.json({ message: "Log deleted successfully" });
  } catch (error) {
    req.log.error({ logId: req.params.logId, status: 500 }, "Error deleting clinical work log");
    res.status(500).json({ message: "Internal server error" });
  }
});

// 1. Case Logs
router.patch("/:studentId/case-logs/:logId", requireAuth, validate(z.object({ supervisorId: idSchema, date: dateSchema, patientAge: nameSchema,
  patientGender: z.enum(["male", "female", "other"]), diagnosisFinal: z.string().trim().min(1).max(8000),
  patientUhid: optionalText, chiefComplaints: optionalText, diagnosisProvisional: optionalText, history: optionalText,
  examination: optionalText, investigations: optionalText, differentialDiagnosis: optionalText, managementPlan: optionalText,
  outcome: optionalText, learningPoints: optionalText, category: optionalText,
  customFields: caseCustomFieldsInputSchema, psychiatryShortCase: psychiatryShortCaseSchema }).strict().partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const guard = await studentEditGuard(
      req,
      res,
      caseLogsTable,
      logId,
      studentId,
      (log) => isPendingOrRejected(log) || (isPsychiatryShortCase(log) && log.status === "verified"),
    );
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    const currentLog = guard.log;
    if (!currentLog) { res.status(404).json({ message: "Log not found" }); return; }
    
    if (req.body.supervisorId) {
      if (!(await validateSupervisor(parseInt(req.body.supervisorId, 10), guard.caller.departmentId!))) {
        res.status(400).json({ message: "Invalid supervisorId" }); return;
      }
      req.body.supervisorId = parseInt(req.body.supervisorId, 10);
    }

    const { caseLogFields, features } = await getDepartmentFeatures(guard.caller.departmentId!);
    const { psychiatryShortCase, ...changes } = req.body;
    const isShortCase = isPsychiatryShortCase(currentLog);
    const nextCategory = changes.category === undefined ? currentLog.category : changes.category;
    if ((isShortCase && nextCategory !== SHORT_CASE_CATEGORY) || isShortCase !== Boolean(psychiatryShortCase)) {
      res.status(400).json({ message: "Use the matching case form to update this entry" }); return;
    }
    if (isShortCase && features.psychiatryWorkspace !== true) {
      res.status(403).json({ message: "Short cases are unavailable for your department" }); return;
    }
    if (isShortCase && (changes.patientUhid ||
      !/^\d+$/.test(changes.patientAge ?? currentLog.patientAge))) {
      res.status(400).json({ message: "Short cases require a whole-number age and do not accept a patient ID" }); return;
    }
    const shortCase = isShortCase ? psychiatryShortCaseValues(psychiatryShortCase) : undefined;
    const defs = caseLogFields ?? [];
    const previousCustomFields = (currentLog.customFields ?? {}) as Record<string, string>;
    let shortCaseSupervisorId: number | undefined;
    let shortCasePatchCustomFields: Record<string, string> | undefined;
    if (shortCase) {
      const nextFields: Record<string, string> = { ...shortCase.customFields };
      const storedConsultantId = Number(previousCustomFields.psychiatryConsultantId);
      const namedConsultantId = changes.supervisorId ??
        (Number.isSafeInteger(storedConsultantId) && storedConsultantId > 0 ? storedConsultantId : currentLog.supervisorId);
      if (psychiatryShortCase.unit) {
        const [consultant] = namedConsultantId
          ? await db
              .select({ fullName: usersTable.fullName })
              .from(usersTable)
              .where(and(eq(usersTable.id, namedConsultantId), eq(usersTable.departmentId, guard.caller.departmentId!)))
              .limit(1)
          : [];
        const chiefId = await resolveUnitChief(guard.caller.departmentId!, psychiatryShortCase.unit);
        if (!chiefId) {
          res.status(409).json({ message: noUnitChiefMessage(psychiatryShortCase.unit) });
          return;
        }
        shortCaseSupervisorId = chiefId;
        if (namedConsultantId) {
          nextFields.psychiatryConsultantId = String(namedConsultantId);
          if (consultant?.fullName) {
            nextFields.psychiatryConsultantName = consultant.fullName;
          } else if (previousCustomFields.psychiatryConsultantName && !changes.supervisorId) {
            nextFields.psychiatryConsultantName = previousCustomFields.psychiatryConsultantName;
          }
        }
      } else if (namedConsultantId != null) {
        if (!changes.supervisorId && Number.isSafeInteger(storedConsultantId) && storedConsultantId > 0) {
          if (!(await validateSupervisor(storedConsultantId, guard.caller.departmentId!))) {
            res.status(400).json({ message: "The recorded consultant is no longer active. Choose a consultant." });
            return;
          }
        } else if (!changes.supervisorId && !(await validateSupervisor(namedConsultantId, guard.caller.departmentId!))) {
          res.status(400).json({ message: "Select a consultant from your department" });
          return;
        }
        shortCaseSupervisorId = namedConsultantId;
      }
      if (currentLog.status === "verified") {
        if (currentLog.reviewedBy != null) {
          nextFields.psychiatryPreviousVerifiedBy = String(currentLog.reviewedBy);
        }
        if (currentLog.reviewedAt != null) {
          nextFields.psychiatryPreviousVerifiedAt = currentLog.reviewedAt instanceof Date
            ? currentLog.reviewedAt.toISOString()
            : String(currentLog.reviewedAt);
        }
      } else {
        if (previousCustomFields.psychiatryPreviousVerifiedBy) {
          nextFields.psychiatryPreviousVerifiedBy = previousCustomFields.psychiatryPreviousVerifiedBy;
        }
        if (previousCustomFields.psychiatryPreviousVerifiedAt) {
          nextFields.psychiatryPreviousVerifiedAt = previousCustomFields.psychiatryPreviousVerifiedAt;
        }
      }
      shortCasePatchCustomFields = nextFields;
    }
    const mergedCustomFields: Record<string, string | null | undefined> = { ...previousCustomFields };
    if (req.body.customFields) {
      for (const [k, v] of Object.entries(req.body.customFields as Record<string, string | null>)) {
        if (v === null || v.trim() === "") {
          delete mergedCustomFields[k];
        } else {
          mergedCustomFields[k] = v;
        }
      }
    }
    const customFieldError = !shortCase && validateLogCustomFieldValues(defs, mergedCustomFields, previousCustomFields);
    if (customFieldError) {
      res.status(400).json({ message: customFieldError });
      return;
    }
    const normalizedCustomFields = normalizeLogCustomFieldValues(defs, mergedCustomFields, previousCustomFields);

    const { patientUhid, ...otherChanges } = changes;
    const updateBody = {
      ...otherChanges,
      ...(shortCaseSupervisorId !== undefined ? { supervisorId: shortCaseSupervisorId } : {}),
      ...(!isShortCase && { patientUhid }),
      customFields: normalizedCustomFields,
      ...(shortCase ? { ...shortCase, customFields: shortCasePatchCustomFields! } : {}),
      ...(isShortCase && currentLog.status === "verified" ? { reviewedBy: null, reviewedAt: null } : {}),
      status: "pending",
      facultyRemarks: null,
      reviewRating: null,
    };
    const [updated] = await db.update(caseLogsTable).set(updateBody)
      .where(and(eq(caseLogsTable.id, logId), eq(caseLogsTable.studentId, studentId), isNull(caseLogsTable.deletedAt),
        isShortCase ? eq(caseLogsTable.status, currentLog.status) : undefined)).returning();
    if (!updated && isShortCase) { res.status(409).json({ message: "The short case changed. Reload it before editing." }); return; }
    if (!updated) { res.status(400).json({ message: "Log not found" }); return; }
    res.json(withoutCasePhotoKey(redactPsychiatryShortCaseId(updated)));
  } catch { res.status(500).json({ message: "Internal server error" }); }
});

// 2. Procedure Logs
router.patch("/:studentId/procedure-logs/:logId", requireAuth, validate(z.object({
  supervisorId: idSchema,
  procedureGroup: nameSchema.optional(),
  procedureName: nameSchema,
  date: dateSchema,
  patientUhid: z.string().trim().max(8000).nullable().optional(),
  patientAge: z.string().trim().max(8000).nullable().optional(),
  competencyLevel: z.string().trim().max(8000).nullable().optional(),
  diagnosis: z.string().max(8000).nullable().optional(),
  sex: z.string().max(8000).nullable().optional(),
  setting: z.string().trim().max(8000).nullable().optional(),
  customFields: customFieldsInputSchema,
}).strict().partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const guard = await studentEditGuard(req, res, procedureLogsTable, logId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    
    if (req.body.supervisorId) {
      if (!(await validateSupervisor(parseInt(req.body.supervisorId, 10), guard.caller.departmentId!))) {
        res.status(400).json({ message: "Invalid supervisorId" }); return;
      }
      req.body.supervisorId = parseInt(req.body.supervisorId, 10);
    }

    const { configSourceId, features: enabledFeatures, procedureLogFields } = await getDepartmentFeatures(guard.caller.departmentId!);
    const freeTextProcedures = !!enabledFeatures.freeTextProcedures;
    const freeTextProcedureGroups = freeTextProcedures && !!enabledFeatures.freeTextProcedureGroups;
    const resulting = { ...guard.log, ...req.body };
    let requiredLogFields: string[] = [];
    let procedureTypeId: number | null = null;
    if (freeTextProcedureGroups) {
      if ("procedureGroup" in req.body) {
        if (!resulting.procedureGroup || resulting.procedureGroup === "N/A") {
          res.status(400).json({ message: "Select a procedure group from your department" }); return;
        }
        const [groupOption] = await db.select({ id: procedureTypesTable.id }).from(procedureTypesTable).where(and(
          eq(procedureTypesTable.departmentId, configSourceId), eq(procedureTypesTable.group, resulting.procedureGroup))).limit(1);
        if (!groupOption) { res.status(400).json({ message: "Select a procedure group from your department" }); return; }
      }
    } else if (!freeTextProcedures) {
      const options = await db.select({ id: procedureTypesTable.id, requiredLogFields: procedureTypesTable.requiredLogFields }).from(procedureTypesTable).where(and(
        eq(procedureTypesTable.departmentId, configSourceId), eq(procedureTypesTable.name, resulting.procedureName), eq(procedureTypesTable.group, resulting.procedureGroup))).limit(2);
      const [option] = options;
      if (!option) { res.status(400).json({ message: "Select a procedure from your department" }); return; }
      requiredLogFields = option.requiredLogFields;
      if ((await departmentPolicy(configSourceId)).policy) {
        if (options.length !== 1) { res.status(409).json({ message: "Procedure catalogue contains duplicate entries" }); return; }
        procedureTypeId = option.id;
      }
    }
    if (freeTextProcedures && !freeTextProcedureGroups && (req.body.procedureName || req.body.procedureGroup)) req.body.procedureGroup = "N/A";

    const dynamicEnabled = !!enabledFeatures.dynamicProcedureFields;
    let updateBody: Record<string, any>;

    if (!dynamicEnabled) {
      if (req.body.customFields && Object.keys(req.body.customFields).length > 0) {
        res.status(400).json({ message: "Custom procedure fields are not enabled for your department" }); return;
      }
      for (const fieldName of ["patientUhid", "patientAge", "competencyLevel"] as const) {
        if (fieldName in req.body) {
          const val = req.body[fieldName];
          if (typeof val !== "string" || !val.trim() || val.trim().length > 160) {
            res.status(400).json({ message: `${fieldName} must be 1-160 characters` }); return;
          }
        }
      }
      if (req.body.setting !== undefined && req.body.setting !== null
        && !(PROCEDURE_SETTINGS as readonly string[]).includes(req.body.setting)) {
        res.status(400).json({ message: "Select a valid setting for this procedure" }); return;
      }

      const requiredError = validateProcedureLogFields(requiredLogFields, resulting, enabledFeatures.procedureClinicalDetails ? PROCEDURE_ROLE_CODES : undefined);
      if (requiredError) { res.status(400).json({ message: requiredError }); return; }

      if (req.body.competencyLevel !== undefined || requiredLogFields.includes("competencyLevel")) {
        if (enabledFeatures.procedureExperience || requiredLogFields.includes("competencyLevel")) {
          if (resulting.competencyLevel !== "N/A" || requiredLogFields.includes("competencyLevel") || !enabledFeatures.procedureClinicalDetails) {
            const [compLevel] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
              eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "competency_level"), eq(departmentCatalogTable.value, resulting.competencyLevel))).limit(1);
            if (!compLevel) { res.status(400).json({ message: "Invalid competency level for your department" }); return; }
          }
        } else if (req.body.competencyLevel !== "N/A") {
          res.status(400).json({ message: "Competency level is not enabled for your department" }); return;
        }
      }

      const { customFields: _ignoredCustomFields, ...restBody } = req.body;
      updateBody = { ...restBody, status: "pending", facultyRemarks: null, facultyVerifiedLevel: null };
    } else {
      const existingLog = guard.log!;
      const activeFields = resolveProcedureFieldDefinitions(procedureLogFields, true);
      const activeCustomIds = new Set(activeFields.filter((f) => !isBuiltInProcedureField(f.id)).map((f) => f.id));
      const prevCustom = (existingLog.customFields && typeof existingLog.customFields === "object" && !Array.isArray(existingLog.customFields))
        ? { ...(existingLog.customFields as Record<string, string>) }
        : {};
      const mergedCustom: Record<string, string> = { ...prevCustom };

      if (req.body.customFields) {
        for (const [key, rawVal] of Object.entries(req.body.customFields as Record<string, string | null>)) {
          if (!activeCustomIds.has(key) && !(key in prevCustom)) {
            res.status(400).json({ message: "Unknown procedure field in submission" }); return;
          }
          if (rawVal === null || rawVal.trim() === "") {
            delete mergedCustom[key];
          } else {
            mergedCustom[key] = rawVal.trim();
          }
        }
      }

      const roleField = activeFields.find((f) => f.id === "competencyLevel");
      if (!roleField && req.body.competencyLevel !== undefined && req.body.competencyLevel !== null) {
        const trimmedRole = String(req.body.competencyLevel).trim();
        if (trimmedRole && trimmedRole.toUpperCase() !== "N/A" && trimmedRole !== existingLog.competencyLevel) {
          res.status(400).json({ message: "Competency level is not enabled for your department" }); return;
        }
      }

      const requiredError = validateDynamicProcedureLogFields({
        requiredFields: requiredLogFields,
        fields: activeFields,
        entry: { ...resulting, customFields: mergedCustom },
        previousEntry: existingLog,
      });
      if (requiredError) { res.status(400).json({ message: requiredError }); return; }

      const cleanOrNa = (val: unknown) => {
        if (typeof val !== "string") return "N/A";
        const trimmed = val.trim();
        return trimmed || "N/A";
      };
      const cleanOrNull = (val: unknown) => {
        if (typeof val !== "string") return null;
        const trimmed = val.trim();
        if (!trimmed || trimmed.toUpperCase() === "N/A") return null;
        return trimmed;
      };

      updateBody = { ...req.body, status: "pending", facultyRemarks: null, facultyVerifiedLevel: null };
      if ("patientUhid" in req.body) updateBody.patientUhid = cleanOrNa(req.body.patientUhid);
      if ("patientAge" in req.body) updateBody.patientAge = cleanOrNa(req.body.patientAge);
      if ("competencyLevel" in req.body) updateBody.competencyLevel = cleanOrNa(req.body.competencyLevel);
      if ("diagnosis" in req.body) updateBody.diagnosis = cleanOrNull(req.body.diagnosis);
      if ("sex" in req.body) updateBody.sex = cleanOrNull(req.body.sex);
      if ("setting" in req.body) updateBody.setting = cleanOrNull(req.body.setting);
      if (req.body.customFields !== undefined) updateBody.customFields = mergedCustom;
    }

    updateBody.procedureTypeId = procedureTypeId;
    const [updated] = await db.update(procedureLogsTable).set(updateBody)
      .where(and(eq(procedureLogsTable.id, logId), eq(procedureLogsTable.studentId, studentId), isNull(procedureLogsTable.deletedAt))).returning();
    if (!updated) { res.status(400).json({ message: "Log not found" }); return; }
    res.json(updated);
  } catch (error) { res.status(500).json({ message: "Internal server error" }); }
});

// 3. Academic Logs
router.patch("/:studentId/academic-logs/:logId", requireAuth, validate(z.object({ supervisorId: idSchema, activityType: nameSchema,
  topic: z.string().trim().min(1).max(4000), date: dateSchema, presenter: optionalText,
  presentationType: z.string().max(160).nullable().optional(),
  description: z.string().max(20000).optional() }).strict().partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const guard = await studentEditGuard(req, res, academicLogsTable, logId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    
    if (req.body.supervisorId) {
      if (!(await validateSupervisor(parseInt(req.body.supervisorId, 10), guard.caller.departmentId!))) {
        res.status(400).json({ message: "Invalid supervisorId" }); return;
      }
      req.body.supervisorId = parseInt(req.body.supervisorId, 10);
    }

    const configSourceId = await resolveConfigDepartmentId(guard.caller.departmentId!);
    const logbook = await getAcademicLogbook(configSourceId);
    // Validate the resulting entry, including a PATCH that changes only marks or
    // dates. The edit guard has already read the row and resolved ownership.
    const resulting = { ...guard.log, ...req.body };
    const existingLog = guard.log!;
    const section = resulting.activityType === existingLog.activityType
      ? academicSectionForRecord(logbook, resulting.activityType, existingLog.description)
      : logbook?.sections.find((item) => item.value === resulting.activityType);
    if (section?.archived && resulting.activityType !== existingLog.activityType) { res.status(400).json({ message: "This logbook section is archived" }); return; }
    if (req.body.activityType && !section) {
      const [option] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
        eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "academic"), eq(departmentCatalogTable.value, req.body.activityType))).limit(1);
      if (!option) { res.status(400).json({ message: "Select an academic activity from your department" }); return; }
    }
    if (section) {
      const error = validateAcademicRecord(section, resulting.description, resulting.date, resulting.presentationType);
      if (error) { res.status(400).json({ message: error }); return; }
    }

    const record = readAcademicRecord(resulting.description);
    const updateBody = { ...req.body, ...(record ? { description: writeAcademicRecord(record.trainingYear, record.values, record.notes, section) } : {}),
      status: "pending", facultyRemarks: null, facultyGrade: null };
    const [updated] = await db.update(academicLogsTable).set(updateBody)
      .where(and(eq(academicLogsTable.id, logId), eq(academicLogsTable.studentId, studentId))).returning();
    if (!updated) { res.status(400).json({ message: "Log not found" }); return; }
    res.json(updated);
  } catch (error: any) { res.status(500).json({ message: "Internal server error" }); }
});

// 4. Conference Logs
router.patch("/:studentId/conference-logs/:logId", requireAuth, validate(z.object({ supervisorId: idSchema.optional().nullable(), conferenceName: nameSchema,
  conferenceType: z.enum(["conference", "cme", "workshop"]), level: optionalText.nullable(), category: optionalText.nullable(),
  role: z.enum(["attended", "presented"]), date: dateOrRangeSchema, location: optionalText.nullable(),
  certificateUrl: optionalText.nullable() }).strict().partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const logId = parseInt(String(req.params.logId), 10);
    const guard = await studentEditGuard(req, res, conferencesTable, logId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    
    if (req.body.supervisorId) {
      if (!(await validateSupervisor(parseInt(req.body.supervisorId, 10), guard.caller.departmentId!))) {
        res.status(400).json({ message: "Invalid supervisorId" }); return;
      }
      req.body.supervisorId = parseInt(req.body.supervisorId, 10);
    }

    const [updated] = await db.update(conferencesTable).set(req.body)
      .where(and(eq(conferencesTable.id, logId), eq(conferencesTable.studentId, studentId), eq(conferencesTable.status, "pending"))).returning();
    if (!updated) { res.status(400).json({ message: "Log no longer pending or not found" }); return; }
    res.json(withoutCertificateFileKey(updated));
  } catch (error) { res.status(500).json({ message: "Internal server error" }); }
});

// 5. Postings
router.patch("/:studentId/postings/:postingId", requireAuth, validate(z.object({ ward: nameSchema, startDate: dateSchema, endDate: dateSchema,
  supervisorId: idSchema }).strict().partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const postingId = parseInt(String(req.params.postingId), 10);
    const { features } = await getDepartmentFeatures(req.user!.departmentId!);
    if (features.hidePostings) {
      res.status(403).json({ message: "Postings are disabled for your department" });
      return;
    }
    const freeTextPostings = !!features.freeTextPostingUnit;
    const allowOtherPosting = features.postingOtherOption === true;
    const guard = await studentEditGuard(req, res, postingsTable, postingId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;
    
    const effStartDate = req.body.startDate || guard.log!.startDate;
    const effEndDate = req.body.endDate || guard.log!.endDate;
    if (effEndDate < effStartDate) {
      res.status(400).json({ message: "End date must be on or after start date" }); return;
    }

    if (req.body.ward) {
      const configSourceId = await resolveConfigDepartmentId(guard.caller.departmentId!);
      const [option] = await db.select({ id: departmentCatalogTable.id }).from(departmentCatalogTable).where(and(
        eq(departmentCatalogTable.departmentId, configSourceId), eq(departmentCatalogTable.kind, "posting"), eq(departmentCatalogTable.value, req.body.ward))).limit(1);
      if (!freeTextPostings && !option && !allowOtherPosting && req.body.ward !== guard.log!.ward) { res.status(400).json({ message: "Select a posting from your department" }); return; }
    }

    if (req.body.supervisorId) {
      if (!(await validateSupervisor(parseInt(req.body.supervisorId, 10), guard.caller.departmentId!))) {
        res.status(400).json({ message: "Invalid supervisorId" }); return;
      }
      req.body.supervisorId = parseInt(req.body.supervisorId, 10);
    }

    // Rejected entries return to the reviewer. Preserve their supervisor when the optional
    // free-text supervisor field is left blank during resubmission.
    const resubmittingRejected = guard.log!.status === "rejected";
    const updateSet = resubmittingRejected
      ? { ...req.body, supervisorId: req.body.supervisorId ?? guard.log!.supervisorId, status: "pending" as const }
      : req.body.supervisorId ? { ...req.body, status: "pending" as const } : req.body;

    const [updated] = await db.update(postingsTable).set(updateSet)
      .where(and(eq(postingsTable.id, postingId), eq(postingsTable.studentId, studentId), inArray(postingsTable.status, ["pending", "rejected"]))).returning();
    if (!updated) { res.status(400).json({ message: "Log no longer editable or not found" }); return; }
    res.json(updated);
  } catch (error) {
    // Never echo the error: a failed query's message carries the SQL plus every bound parameter.
    req.log.error({ postingId: req.params.postingId, status: 500 }, "Error updating posting");
    res.status(500).json({ message: "Internal server error" });
  }
});

// 6. Certifications
router.patch("/:studentId/certifications/:certId", requireAuth, validate(z.object({ title: nameSchema, provider: nameSchema, issueDate: dateSchema,
  expiryDate: dateSchema, certificateUrl: z.string().url().max(2000).refine((value) => new URL(value).protocol === "https:", "Use an HTTPS URL")
}).strict().partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const certId = String(req.params.certId);
    if (!isUuid(certId)) { res.status(404).json({ message: "Log not found" }); return; }
    const guard = await studentEditGuard(req, res, certificationsTable, certId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;

    const effIssueDateRaw = req.body.issueDate ? new Date(req.body.issueDate + "T00:00:00Z") : guard.log!.issueDate;
    const effExpiryDateRaw = req.body.expiryDate ? new Date(req.body.expiryDate + "T00:00:00Z") : guard.log!.expiryDate;
    
    if (effExpiryDateRaw < effIssueDateRaw) {
      res.status(400).json({ message: "Expiry must be on or after issue date" }); return;
    }

    const updateSet = { ...req.body };
    if (req.body.issueDate) updateSet.issueDate = new Date(req.body.issueDate + "T00:00:00Z");
    if (req.body.expiryDate) updateSet.expiryDate = new Date(req.body.expiryDate + "T00:00:00Z");

    const [updated] = await db.update(certificationsTable).set(updateSet)
      .where(and(eq(certificationsTable.id, certId), eq(certificationsTable.studentId, studentId), eq((certificationsTable as any).status, "pending"))).returning();
    if (!updated) { res.status(400).json({ message: "Log no longer pending or not found" }); return; }
    res.json(withoutCertificateFileKey(updated));
  } catch (error) { res.status(500).json({ message: "Internal server error" }); }
});

// 7. Awards
router.get("/:studentId/awards", async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;
    const awardsFilter = caller.role === "professor"
      ? and(eq(awardsTable.studentId, studentId), eq(awardsTable.supervisorId, caller.id))
      : eq(awardsTable.studentId, studentId);
    const data = await db
      .select({
        id: awardsTable.id,
        date: awardsTable.date,
        description: awardsTable.description,
        supervisorId: awardsTable.supervisorId,
        supervisorName: usersTable.fullName,
        status: awardsTable.status,
        facultyRemarks: awardsTable.facultyRemarks,
      })
      .from(awardsTable)
      .leftJoin(usersTable, eq(awardsTable.supervisorId, usersTable.id))
      .where(awardsFilter)
      .orderBy(desc(awardsTable.createdAt));
      
    res.json({ data });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/:studentId/awards", requireResidentWriteAccess, validate(z.object({
  date: dateSchema, 
  description: z.string().trim().min(1).max(2000)
}).strict()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const caller = req.user!;
    
    const { date, description } = req.body;
    
    const [hod] = await db.select({ id: usersTable.id }).from(usersTable)
      .where(and(eq(usersTable.departmentId, caller.departmentId!), eq(usersTable.role, "hod"), eq(usersTable.status, "approved"))).limit(1);

    if (!hod) {
      res.status(400).json({ message: "No active Head of Department found for your department to assign as supervisor." }); return;
    }
    
    const supervisorId = hod.id;
    
    const [inserted] = await db.insert(awardsTable).values({
      studentId,
      date,
      description,
      supervisorId: supervisorId,
    }).returning();
    res.status(201).json(inserted);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/:studentId/awards/:awardId", requireAuth, validate(z.object({ 
  date: dateSchema, 
  description: z.string().trim().min(1).max(2000)
}).strict().partial()), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const awardId = parseInt(String(req.params.awardId), 10);
    const guard = await studentEditGuard(req, res, awardsTable, awardId, studentId);
    if (guard.error) { res.status(guard.error).json({ message: guard.message }); return; }
    if (rejectExpiredResidentWrite(req, res)) return;

    const [updated] = await db.update(awardsTable).set(req.body)
      .where(and(eq(awardsTable.id, awardId), eq(awardsTable.studentId, studentId), eq((awardsTable as any).status, "pending"))).returning();
    if (!updated) { res.status(400).json({ message: "Log no longer pending or not found" }); return; }
    res.json(updated);
  } catch (error: any) { res.status(500).json({ message: "Internal server error" }); }
});

router.patch("/:studentId/awards/:awardId/review", requireAuth, requireRole(["professor", "hod"]),
  validate(reviewBody), async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    const awardId = parseInt(String(req.params.awardId), 10);
    if (isNaN(studentId) || isNaN(awardId)) { res.status(400).json({ message: "Invalid id" }); return; }
    const reviewer = req.user!;

    const [award] = await db.select({ supervisorId: awardsTable.supervisorId, studentId: awardsTable.studentId })
      .from(awardsTable).where(and(eq(awardsTable.id, awardId), eq(awardsTable.studentId, studentId))).limit(1);
    if (!award) { res.status(404).json({ message: "Award not found" }); return; }

    if (reviewer.role === "professor" && award.supervisorId !== reviewer.id) {
      res.status(403).json({ message: "Award not assigned to you" }); return;
    }

    const [studentRow] = await db.select({ departmentId: usersTable.departmentId })
      .from(studentsTable).innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.id, studentId)).limit(1);
    if (!studentRow || studentRow.departmentId !== reviewer.departmentId) {
      res.status(403).json({ message: "Award not assigned to you" }); return;
    }

    const updatePayload = {
      status: req.body.status,
      facultyRemarks: req.body.remarks || null,
    };

    const [updated] = await db.update(awardsTable)
      .set(updatePayload)
      .where(and(eq(awardsTable.id, awardId), eq(awardsTable.status, "pending")))
      .returning();

    if (!updated) {
      res.status(400).json({ message: "This log has already been reviewed" });
      return;
    }

    res.json(updated);
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/:studentId/alerts", requireAuth, async (req, res) => {
  try {
    const studentId = parseInt(String(req.params.studentId), 10);
    if (isNaN(studentId) || studentId < 1) { res.status(400).json({ message: "Invalid studentId" }); return; }

    const caller = req.user!;
    const [student] = await db
      .select({ id: studentsTable.id, userId: studentsTable.userId, departmentId: usersTable.departmentId })
      .from(studentsTable)
      .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
      .where(eq(studentsTable.id, studentId))
      .limit(1);

    if (!student) { res.status(404).json({ message: "Student not found" }); return; }

    if (caller.role === "student") {
      if (student.userId !== caller.id) { res.status(403).json({ message: "Forbidden: you may only view your own alerts" }); return; }
    } else if (caller.role === "professor" || caller.role === "hod") {
      if (!caller.departmentId || student.departmentId !== caller.departmentId) {
        res.status(403).json({ message: "Forbidden: student is outside your department" });
        return;
      }
    } else {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    const { configSourceId, features } = await getDepartmentFeatures(student.departmentId!);
    if (!features.rotationProcedureAlerts) {
      res.status(403).json({ message: "Weekly prompts and rotation alerts are not enabled for this department" });
      return;
    }

    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const [recentCase] = await db.select({ id: caseLogsTable.id }).from(caseLogsTable)
      .where(and(eq(caseLogsTable.studentId, studentId), isNull(caseLogsTable.deletedAt), sql`${caseLogsTable.date} >= ${cutoff}`)).limit(1);
    const [recentProc] = await db.select({ id: procedureLogsTable.id }).from(procedureLogsTable)
      .where(and(eq(procedureLogsTable.studentId, studentId), isNull(procedureLogsTable.deletedAt), sql`${procedureLogsTable.date} >= ${cutoff}`)).limit(1);
    const [recentAcad] = await db.select({ id: academicLogsTable.id }).from(academicLogsTable)
      .where(and(eq(academicLogsTable.studentId, studentId), sql`${academicLogsTable.date} >= ${cutoff}`)).limit(1);

    const weeklyPromptDue = !recentCase && !recentProc && !recentAcad;

    const studentPostings = await db
      .select({ ward: postingsTable.ward, startDate: postingsTable.startDate, endDate: postingsTable.endDate })
      .from(postingsTable)
      .where(eq(postingsTable.studentId, studentId));

    const targets = await db
      .select({
        postingValue: postingProcedureTargetsTable.postingValue,
        procedureTypeId: postingProcedureTargetsTable.procedureTypeId,
        procedureName: procedureTypesTable.name,
        required: postingProcedureTargetsTable.required,
      })
      .from(postingProcedureTargetsTable)
      .innerJoin(procedureTypesTable, eq(procedureTypesTable.id, postingProcedureTargetsTable.procedureTypeId))
      .where(eq(postingProcedureTargetsTable.departmentId, configSourceId));

    const procCounts = await db
      .select({
        procedureTypeId: procedureLogsTable.procedureTypeId,
        total: count(),
      })
      .from(procedureLogsTable)
      .where(and(eq(procedureLogsTable.studentId, studentId), isNull(procedureLogsTable.deletedAt)))
      .groupBy(procedureLogsTable.procedureTypeId);

    const countByType = new Map(procCounts.map((r) => [r.procedureTypeId, Number(r.total)]));
    const activeWards = new Set(studentPostings.map((p) => p.ward));

    const rotationAlerts = targets
      .filter((t) => activeWards.has(t.postingValue))
      .map((t) => {
        const achieved = countByType.get(t.procedureTypeId) ?? 0;
        return {
          postingValue: t.postingValue,
          procedureTypeId: t.procedureTypeId,
          procedureName: t.procedureName,
          required: t.required,
          achieved,
          behindSchedule: achieved < t.required,
        };
      })
      .filter((a) => a.behindSchedule);

    res.json({
      studentId,
      weeklyPrompt: { due: weeklyPromptDue, windowDays: 7 },
      rotationAlerts,
    });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error loading student alerts");
    res.status(500).json({ message: "Internal server error" });
  }
});

export default router;

