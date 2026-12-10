import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  auditTable,
  COMPETENCY_ASSESSMENT_KINDS,
  competencyAssessmentsTable,
  db,
  studentsTable,
  usersTable,
} from "@workspace/db";
import { requireAuth, requireDepartment, requireRole } from "../middlewares/auth.js";
import { getDepartmentFeatures } from "../lib/department-features.js";
import { dateSchema, validate } from "../lib/validation.js";

const router: IRouter = Router();
router.use(requireAuth, requireDepartment);

const createBody = z.object({
  assessmentKind: z.enum(COMPETENCY_ASSESSMENT_KINDS),
  title: z.string().trim().min(1).max(300),
  date: dateSchema,
  rating: z.number().int().min(1).max(9).nullable().optional(),
  milestoneAchieved: z.boolean().optional(),
  clinicalSetting: z.string().trim().max(200).nullable().optional(),
  feedback: z.string().trim().max(2000).nullable().optional(),
}).strict();

router.get("/students/:studentId", async (req, res) => {
  try {
    const studentId = Number(req.params.studentId);
    if (!Number.isSafeInteger(studentId) || studentId < 1) {
      res.status(400).json({ message: "Invalid studentId" });
      return;
    }
    const caller = req.user!;
    const [student] = await db
      .select({ id: studentsTable.id, userId: studentsTable.userId, departmentId: usersTable.departmentId })
      .from(studentsTable)
      .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
      .where(eq(studentsTable.id, studentId))
      .limit(1);

    if (!student) { res.status(404).json({ message: "Student not found" }); return; }

    if (caller.role === "student") {
      if (student.userId !== caller.id) { res.status(403).json({ message: "Forbidden: you may only view your own assessments" }); return; }
    } else if (caller.role === "professor" || caller.role === "hod") {
      if (student.departmentId !== caller.departmentId) {
        res.status(403).json({ message: "Forbidden: student belongs to another department" });
        return;
      }
    } else {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    const { features } = await getDepartmentFeatures(student.departmentId!);
    if (!features.competencyAssessments) {
      res.status(403).json({ message: "Competency-based assessments are not enabled for this department" });
      return;
    }

    const rows = await db
      .select({
        id: competencyAssessmentsTable.id,
        studentId: competencyAssessmentsTable.studentId,
        assessorId: competencyAssessmentsTable.assessorId,
        assessorName: usersTable.fullName,
        assessmentKind: competencyAssessmentsTable.assessmentKind,
        title: competencyAssessmentsTable.title,
        date: competencyAssessmentsTable.date,
        rating: competencyAssessmentsTable.rating,
        milestoneAchieved: competencyAssessmentsTable.milestoneAchieved,
        clinicalSetting: competencyAssessmentsTable.clinicalSetting,
        feedback: competencyAssessmentsTable.feedback,
        createdAt: competencyAssessmentsTable.createdAt,
      })
      .from(competencyAssessmentsTable)
      .leftJoin(usersTable, eq(usersTable.id, competencyAssessmentsTable.assessorId))
      .where(eq(competencyAssessmentsTable.studentId, studentId))
      .orderBy(desc(competencyAssessmentsTable.date), desc(competencyAssessmentsTable.id));

    res.json({ data: rows });
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error fetching competency assessments");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/students/:studentId", requireRole(["professor", "hod"]), validate(createBody), async (req, res) => {
  try {
    const studentId = Number(req.params.studentId);
    if (!Number.isSafeInteger(studentId) || studentId < 1) {
      res.status(400).json({ message: "Invalid studentId" });
      return;
    }
    const caller = req.user!;
    const [student] = await db
      .select({ id: studentsTable.id, departmentId: usersTable.departmentId })
      .from(studentsTable)
      .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
      .where(eq(studentsTable.id, studentId))
      .limit(1);

    if (!student) { res.status(404).json({ message: "Student not found" }); return; }
    if (student.departmentId !== caller.departmentId) {
      res.status(403).json({ message: "Forbidden: student belongs to another department" });
      return;
    }

    const { features } = await getDepartmentFeatures(caller.departmentId!);
    if (!features.competencyAssessments) {
      res.status(403).json({ message: "Competency-based assessments are not enabled for this department" });
      return;
    }

    const body = req.body as z.infer<typeof createBody>;
    const [inserted] = await db.transaction(async (tx) => {
      const rows = await tx.insert(competencyAssessmentsTable).values({
        studentId,
        assessorId: caller.id,
        assessmentKind: body.assessmentKind,
        title: body.title,
        date: body.date,
        rating: body.rating ?? null,
        milestoneAchieved: body.milestoneAchieved ?? false,
        clinicalSetting: body.clinicalSetting ?? null,
        feedback: body.feedback ?? null,
      }).returning();

      await tx.insert(auditTable).values({
        tableName: "competency_assessments",
        recordId: String(rows[0].id),
        action: "CREATE",
        performedById: caller.id,
        beforeState: null,
        afterState: { studentId, assessmentKind: body.assessmentKind },
      });
      return rows;
    });

    res.status(201).json(inserted);
  } catch (error) {
    req.log.error({ studentId: req.params.studentId, status: 500 }, "Error creating competency assessment");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/:id", requireRole(["professor", "hod"]), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      res.status(400).json({ message: "Invalid assessment ID" });
      return;
    }
    const caller = req.user!;
    const [row] = await db
      .select({
        id: competencyAssessmentsTable.id,
        assessorId: competencyAssessmentsTable.assessorId,
        departmentId: usersTable.departmentId,
      })
      .from(competencyAssessmentsTable)
      .innerJoin(studentsTable, eq(studentsTable.id, competencyAssessmentsTable.studentId))
      .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
      .where(eq(competencyAssessmentsTable.id, id))
      .limit(1);

    if (!row) { res.status(404).json({ message: "Assessment not found" }); return; }
    if (row.departmentId !== caller.departmentId) {
      res.status(403).json({ message: "Forbidden: assessment belongs to another department" });
      return;
    }
    if (caller.role === "professor" && row.assessorId !== caller.id) {
      res.status(403).json({ message: "Forbidden: you may only delete assessments you created" });
      return;
    }

    const { features } = await getDepartmentFeatures(caller.departmentId!);
    if (!features.competencyAssessments) {
      res.status(403).json({ message: "Competency-based assessments are not enabled for this department" });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.delete(competencyAssessmentsTable).where(eq(competencyAssessmentsTable.id, id));
      await tx.insert(auditTable).values({
        tableName: "competency_assessments",
        recordId: String(id),
        action: "DELETE",
        performedById: caller.id,
        beforeState: { id },
        afterState: null,
      });
    });

    res.json({ deleted: true, id });
  } catch (error) {
    req.log.error({ id: req.params.id, status: 500 }, "Error deleting competency assessment");
    res.status(500).json({ message: "Internal server error" });
  }
});

export default router;
