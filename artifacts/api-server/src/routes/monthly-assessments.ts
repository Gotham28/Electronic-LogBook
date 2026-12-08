import { Router, type IRouter } from "express";
import { and, asc, eq } from "drizzle-orm";
import { aliasedTable } from "drizzle-orm";
import { z } from "zod";
import { db, departmentsTable, monthlyAssessmentsTable, studentsTable, usersTable } from "@workspace/db";
import {
  computeMonthlyAssessmentTotal,
  monthlyAssessmentCreateSchema,
  monthlyAssessmentPatchSchema,
} from "@workspace/api-zod";
import { requireAuth, requireDepartment, requireRole } from "../middlewares/auth.js";
import { idSchema, validate } from "../lib/validation.js";
import { findStudent, callerCanAccessStudent, callerCanWriteForStudent } from "../lib/appraisals.js";
import { getDepartmentFeatures } from "../lib/department-features.js";

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const direct = "code" in error ? (error as { code?: unknown }).code : undefined;
  if (typeof direct === "string") return direct;
  const cause = "cause" in error ? (error as { cause?: unknown }).cause : undefined;
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    const nested = (cause as { code?: unknown }).code;
    if (typeof nested === "string") return nested;
  }
  return undefined;
}

const uuidSchema = z.string().uuid();
const router: IRouter = Router();
const staff = requireRole(["professor", "hod"]);
router.use(requireAuth, requireRole(["student", "professor", "hod"]), requireDepartment);

const monthlyAssessmentStudentUsers = aliasedTable(usersTable, "monthly_assessment_student_users");

async function listStudentMonthlyAssessments(studentId: number) {
  const rows = await db
    .select({
      id: monthlyAssessmentsTable.id,
      studentId: monthlyAssessmentsTable.studentId,
      evaluatorId: monthlyAssessmentsTable.evaluatorId,
      month: monthlyAssessmentsTable.month,
      year: monthlyAssessmentsTable.year,
      assessmentDate: monthlyAssessmentsTable.assessmentDate,
      attitudeScore: monthlyAssessmentsTable.attitudeScore,
      conductScore: monthlyAssessmentsTable.conductScore,
      integrityWorkingPotentialScore: monthlyAssessmentsTable.integrityWorkingPotentialScore,
      interactionSupportingStaffScore: monthlyAssessmentsTable.interactionSupportingStaffScore,
      interactionFacultyScore: monthlyAssessmentsTable.interactionFacultyScore,
      groupWorkingPotentialScore: monthlyAssessmentsTable.groupWorkingPotentialScore,
      dependentInWorkScore: monthlyAssessmentsTable.dependentInWorkScore,
      participationDepartmentWorkScore: monthlyAssessmentsTable.participationDepartmentWorkScore,
      communicationSkillScore: monthlyAssessmentsTable.communicationSkillScore,
      remarks: monthlyAssessmentsTable.remarks,
      createdAt: monthlyAssessmentsTable.createdAt,
      updatedAt: monthlyAssessmentsTable.updatedAt,
      studentName: monthlyAssessmentStudentUsers.fullName,
      registrationNumber: studentsTable.registrationNumber,
      batch: studentsTable.batch,
      departmentName: departmentsTable.name,
      evaluatorName: usersTable.fullName,
    })
    .from(monthlyAssessmentsTable)
    .innerJoin(studentsTable, eq(monthlyAssessmentsTable.studentId, studentsTable.id))
    .innerJoin(monthlyAssessmentStudentUsers, eq(studentsTable.userId, monthlyAssessmentStudentUsers.id))
    .innerJoin(departmentsTable, eq(monthlyAssessmentStudentUsers.departmentId, departmentsTable.id))
    .innerJoin(usersTable, eq(monthlyAssessmentsTable.evaluatorId, usersTable.id))
    .where(eq(monthlyAssessmentsTable.studentId, studentId))
    .orderBy(asc(monthlyAssessmentsTable.year), asc(monthlyAssessmentsTable.month), asc(monthlyAssessmentsTable.createdAt));

  return rows.map((row) => ({
    ...row,
    totalScore: computeMonthlyAssessmentTotal(row),
  }));
}

async function isMonthlyAssessmentEnabled(departmentId: number): Promise<boolean> {
  const { features } = await getDepartmentFeatures(departmentId);
  return features.monthlyAssessment === true;
}

router.get("/students", staff, async (req, res) => {
  const caller = req.user!;
  try {
    const students = await db
      .select({
        id: studentsTable.id,
        name: usersTable.fullName,
        registrationNumber: studentsTable.registrationNumber,
        batch: studentsTable.batch,
        mentorId: studentsTable.mentorId,
      })
      .from(studentsTable)
      .innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(
        and(
          eq(usersTable.departmentId, caller.departmentId!),
          eq(usersTable.role, "student"),
          eq(usersTable.status, "approved"),
        ),
      )
      .orderBy(usersTable.fullName);

    res.json(
      students.map(({ mentorId, ...student }) => ({
        ...student,
        canWrite: caller.role === "hod" || mentorId === caller.id,
      })),
    );
  } catch {
    req.log.error({ status: 500 }, "Failed to load monthly assessment student list");
    res.status(500).json({ message: "Could not load students for monthly assessment" });
  }
});

router.get("/mine", requireRole(["student"]), async (req, res) => {
  try {
    const [student] = await db
      .select({ id: studentsTable.id })
      .from(studentsTable)
      .where(eq(studentsTable.userId, req.user!.id))
      .limit(1);
    if (!student) {
      res.status(404).json({ message: "Student profile not found" });
      return;
    }
    res.json(await listStudentMonthlyAssessments(student.id));
  } catch {
    req.log.error({ status: 500 }, "Failed to load student monthly assessments");
    res.status(500).json({ message: "Could not load monthly assessments" });
  }
});

router.get("/students/:studentId", staff, async (req, res) => {
  const parsed = idSchema.safeParse(req.params.studentId);
  if (!parsed.success) {
    res.status(400).json({ message: "Invalid student ID" });
    return;
  }
  try {
    const student = await findStudent(parsed.data);
    if (!student) {
      res.status(404).json({ message: "Student not found" });
      return;
    }
    if (!callerCanAccessStudent(req.user!, student)) {
      res.status(403).json({ message: "Student is outside your monthly assessment access scope" });
      return;
    }
    res.json(await listStudentMonthlyAssessments(student.id));
  } catch {
    req.log.error({ studentId: parsed.data, status: 500 }, "Failed to load monthly assessments for student");
    res.status(500).json({ message: "Could not load monthly assessments" });
  }
});

router.post("/students/:studentId", staff, validate(monthlyAssessmentCreateSchema), async (req, res) => {
  const parsed = idSchema.safeParse(req.params.studentId);
  if (!parsed.success) {
    res.status(400).json({ message: "Invalid student ID" });
    return;
  }
  const caller = req.user!;
  try {
    const student = await findStudent(parsed.data);
    if (!student) {
      res.status(404).json({ message: "Student not found" });
      return;
    }
    if (!callerCanWriteForStudent(caller, student)) {
      res.status(403).json({ message: "Only the resident's mentor or the HOD can save this monthly assessment" });
      return;
    }
    if (!(await isMonthlyAssessmentEnabled(caller.departmentId!))) {
      res.status(403).json({ message: "Monthly assessment is not enabled for this department" });
      return;
    }

    const body = req.body as z.infer<typeof monthlyAssessmentCreateSchema>;
    const existing = await db
      .select({ id: monthlyAssessmentsTable.id })
      .from(monthlyAssessmentsTable)
      .where(
        and(
          eq(monthlyAssessmentsTable.studentId, student.id),
          eq(monthlyAssessmentsTable.month, body.month),
          eq(monthlyAssessmentsTable.year, body.year),
        ),
      )
      .limit(1);
    if (existing.length > 0) {
      res.status(409).json({ message: "A monthly assessment already exists for this student, month and year." });
      return;
    }

    const [created] = await db
      .insert(monthlyAssessmentsTable)
      .values({
        studentId: student.id,
        evaluatorId: caller.id,
        month: body.month,
        year: body.year,
        assessmentDate: body.assessmentDate,
        attitudeScore: body.attitudeScore,
        conductScore: body.conductScore,
        integrityWorkingPotentialScore: body.integrityWorkingPotentialScore,
        interactionSupportingStaffScore: body.interactionSupportingStaffScore,
        interactionFacultyScore: body.interactionFacultyScore,
        groupWorkingPotentialScore: body.groupWorkingPotentialScore,
        dependentInWorkScore: body.dependentInWorkScore,
        participationDepartmentWorkScore: body.participationDepartmentWorkScore,
        communicationSkillScore: body.communicationSkillScore,
        remarks: (body.remarks ?? "").trim() || null,
      })
      .returning({ id: monthlyAssessmentsTable.id });

    res.status(201).json({
      id: created.id,
      totalScore: computeMonthlyAssessmentTotal(body),
      message: "Monthly assessment saved",
    });
  } catch (error) {
    if (postgresErrorCode(error) === "23505") {
      res.status(409).json({ message: "A monthly assessment already exists for this student, month and year." });
      return;
    }
    req.log.error({ studentId: parsed.data, status: 500 }, "Failed to save monthly assessment");
    res.status(500).json({ message: "Could not save monthly assessment" });
  }
});

router.patch("/students/:studentId/:id", staff, validate(monthlyAssessmentPatchSchema), async (req, res) => {
  const parsedStudentId = idSchema.safeParse(req.params.studentId);
  if (!parsedStudentId.success) {
    res.status(400).json({ message: "Invalid student ID" });
    return;
  }
  const parsedRecordId = uuidSchema.safeParse(req.params.id);
  if (!parsedRecordId.success) {
    res.status(400).json({ message: "Invalid monthly assessment ID" });
    return;
  }
  const caller = req.user!;
  try {
    const student = await findStudent(parsedStudentId.data);
    if (!student) {
      res.status(404).json({ message: "Student not found" });
      return;
    }
    if (!callerCanWriteForStudent(caller, student)) {
      res.status(403).json({ message: "Only the resident's mentor or the HOD can update this monthly assessment" });
      return;
    }
    if (!(await isMonthlyAssessmentEnabled(caller.departmentId!))) {
      res.status(403).json({ message: "Monthly assessment is not enabled for this department" });
      return;
    }

    const [existing] = await db
      .select()
      .from(monthlyAssessmentsTable)
      .where(
        and(
          eq(monthlyAssessmentsTable.id, parsedRecordId.data),
          eq(monthlyAssessmentsTable.studentId, student.id),
        ),
      )
      .limit(1);
    if (!existing) {
      res.status(404).json({ message: "Monthly assessment not found" });
      return;
    }
    if (caller.role === "professor" && existing.evaluatorId !== caller.id) {
      res.status(403).json({ message: "Only the faculty evaluator who created this record or the HOD can edit it" });
      return;
    }

    const body = req.body as z.infer<typeof monthlyAssessmentPatchSchema>;
    const updates: Partial<typeof monthlyAssessmentsTable.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (body.assessmentDate !== undefined) updates.assessmentDate = body.assessmentDate;
    if (body.attitudeScore !== undefined) updates.attitudeScore = body.attitudeScore;
    if (body.conductScore !== undefined) updates.conductScore = body.conductScore;
    if (body.integrityWorkingPotentialScore !== undefined) updates.integrityWorkingPotentialScore = body.integrityWorkingPotentialScore;
    if (body.interactionSupportingStaffScore !== undefined) updates.interactionSupportingStaffScore = body.interactionSupportingStaffScore;
    if (body.interactionFacultyScore !== undefined) updates.interactionFacultyScore = body.interactionFacultyScore;
    if (body.groupWorkingPotentialScore !== undefined) updates.groupWorkingPotentialScore = body.groupWorkingPotentialScore;
    if (body.dependentInWorkScore !== undefined) updates.dependentInWorkScore = body.dependentInWorkScore;
    if (body.participationDepartmentWorkScore !== undefined) updates.participationDepartmentWorkScore = body.participationDepartmentWorkScore;
    if (body.communicationSkillScore !== undefined) updates.communicationSkillScore = body.communicationSkillScore;
    if (body.remarks !== undefined) updates.remarks = (body.remarks ?? "").trim() || null;

    const [updated] = await db
      .update(monthlyAssessmentsTable)
      .set(updates)
      .where(
        and(
          eq(monthlyAssessmentsTable.id, parsedRecordId.data),
          eq(monthlyAssessmentsTable.studentId, student.id),
        ),
      )
      .returning();

    res.status(200).json({
      id: updated.id,
      totalScore: computeMonthlyAssessmentTotal(updated),
      message: "Monthly assessment updated",
    });
  } catch {
    req.log.error({ studentId: parsedStudentId.data, status: 500 }, "Failed to update monthly assessment");
    res.status(500).json({ message: "Could not update monthly assessment" });
  }
});

router.delete("/students/:studentId/:id", staff, async (req, res) => {
  const parsedStudentId = idSchema.safeParse(req.params.studentId);
  if (!parsedStudentId.success) {
    res.status(400).json({ message: "Invalid student ID" });
    return;
  }
  const parsedRecordId = uuidSchema.safeParse(req.params.id);
  if (!parsedRecordId.success) {
    res.status(400).json({ message: "Invalid monthly assessment ID" });
    return;
  }
  const caller = req.user!;
  try {
    const student = await findStudent(parsedStudentId.data);
    if (!student) {
      res.status(404).json({ message: "Student not found" });
      return;
    }
    if (!callerCanWriteForStudent(caller, student)) {
      res.status(403).json({ message: "Only the resident's mentor or the HOD can delete this monthly assessment" });
      return;
    }
    if (!(await isMonthlyAssessmentEnabled(caller.departmentId!))) {
      res.status(403).json({ message: "Monthly assessment is not enabled for this department" });
      return;
    }

    const [existing] = await db
      .select({ id: monthlyAssessmentsTable.id, evaluatorId: monthlyAssessmentsTable.evaluatorId })
      .from(monthlyAssessmentsTable)
      .where(
        and(
          eq(monthlyAssessmentsTable.id, parsedRecordId.data),
          eq(monthlyAssessmentsTable.studentId, student.id),
        ),
      )
      .limit(1);
    if (!existing) {
      res.status(404).json({ message: "Monthly assessment not found" });
      return;
    }
    if (caller.role === "professor" && existing.evaluatorId !== caller.id) {
      res.status(403).json({ message: "Only the faculty evaluator who created this record or the HOD can delete it" });
      return;
    }

    await db
      .delete(monthlyAssessmentsTable)
      .where(
        and(
          eq(monthlyAssessmentsTable.id, parsedRecordId.data),
          eq(monthlyAssessmentsTable.studentId, student.id),
        ),
      );

    res.status(200).json({ id: parsedRecordId.data, message: "Monthly assessment deleted" });
  } catch {
    req.log.error({ studentId: parsedStudentId.data, status: 500 }, "Failed to delete monthly assessment");
    res.status(500).json({ message: "Could not delete monthly assessment" });
  }
});

export default router;
