import { Router, type IRouter } from "express";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  auditTable,
  caseLogsTable,
  collegesTable,
  db,
  departmentsTable,
  finalCompletionDecisionsTable,
  procedureLogsTable,
  researchTable,
  studentsTable,
  usersTable,
} from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { validate } from "../lib/validation.js";

const router: IRouter = Router();
router.use(requireAuth, requireRole(["dean"]));

async function resolveDeanCollegeId(userId: number): Promise<number | null> {
  const [user] = await db
    .select({ collegeId: usersTable.collegeId })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  return user?.collegeId ?? null;
}

router.get("/summary", async (req, res) => {
  try {
    const collegeId = await resolveDeanCollegeId(req.user!.id);
    if (!collegeId) {
      res.status(403).json({ message: "Dean account is not assigned to a college" });
      return;
    }

    const [college] = await db
      .select({ id: collegesTable.id, name: collegesTable.name, code: collegesTable.code })
      .from(collegesTable)
      .where(eq(collegesTable.id, collegeId))
      .limit(1);

    if (!college) {
      res.status(404).json({ message: "College not found" });
      return;
    }

    const depts = await db
      .select({ id: departmentsTable.id, name: departmentsTable.name, code: departmentsTable.code })
      .from(departmentsTable)
      .where(and(eq(departmentsTable.collegeId, collegeId), eq(departmentsTable.isTest, false)))
      .orderBy(departmentsTable.name);

    const summaries = await Promise.all(
      depts.map(async (dept) => {
        const studentRows = await db
          .select({ studentId: studentsTable.id })
          .from(studentsTable)
          .innerJoin(usersTable, eq(usersTable.id, studentsTable.userId))
          .where(and(eq(usersTable.departmentId, dept.id), eq(usersTable.status, "approved")));

        const studentIds = studentRows.map((r) => r.studentId);
        if (!studentIds.length) {
          return {
            departmentId: dept.id,
            departmentName: dept.name,
            residentCount: 0,
            caseLogs: { total: 0, verified: 0 },
            procedureLogs: { total: 0, verified: 0 },
            thesisApproved: 0,
            finalCompletionPendingDean: 0,
          };
        }

        const [cases] = await db
          .select({
            total: count(),
            verified: sql<number>`count(*) filter (where ${caseLogsTable.status} = 'verified')`,
          })
          .from(caseLogsTable)
          .where(and(inArray(caseLogsTable.studentId, studentIds), isNull(caseLogsTable.deletedAt)));

        const [procs] = await db
          .select({
            total: count(),
            verified: sql<number>`count(*) filter (where ${procedureLogsTable.status} = 'verified')`,
          })
          .from(procedureLogsTable)
          .where(and(inArray(procedureLogsTable.studentId, studentIds), isNull(procedureLogsTable.deletedAt)));

        const [thesis] = await db
          .select({ approved: count() })
          .from(researchTable)
          .where(and(inArray(researchTable.studentId, studentIds), eq(researchTable.finalSubmissionStatus, "approved")));

        const [pendingDean] = await db
          .select({ pending: count() })
          .from(finalCompletionDecisionsTable)
          .where(and(
            eq(finalCompletionDecisionsTable.departmentId, dept.id),
            eq(finalCompletionDecisionsTable.outcome, "approved"),
            isNull(finalCompletionDecisionsTable.deanSignedAt),
          ));

        return {
          departmentId: dept.id,
          departmentName: dept.name,
          residentCount: studentIds.length,
          caseLogs: { total: Number(cases?.total ?? 0), verified: Number(cases?.verified ?? 0) },
          procedureLogs: { total: Number(procs?.total ?? 0), verified: Number(procs?.verified ?? 0) },
          thesisApproved: Number(thesis?.approved ?? 0),
          finalCompletionPendingDean: Number(pendingDean?.pending ?? 0),
        };
      }),
    );

    res.json({ college, departments: summaries });
  } catch (error) {
    req.log.error({ userId: req.user!.id, status: 500 }, "Error loading dean summary");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post(
  "/final-completion/:decisionId/countersign",
  validate(z.object({ remarks: z.string().trim().max(1000).nullable().optional() }).strict()),
  async (req, res) => {
    try {
      const collegeId = await resolveDeanCollegeId(req.user!.id);
      if (!collegeId) {
        res.status(403).json({ message: "Dean account is not assigned to a college" });
        return;
      }

      const decisionId = Number(req.params.decisionId);
      if (!Number.isSafeInteger(decisionId) || decisionId < 1) {
        res.status(400).json({ message: "Invalid decisionId" });
        return;
      }

      const [decision] = await db
        .select({
          id: finalCompletionDecisionsTable.id,
          outcome: finalCompletionDecisionsTable.outcome,
          deanSignedAt: finalCompletionDecisionsTable.deanSignedAt,
          collegeId: departmentsTable.collegeId,
        })
        .from(finalCompletionDecisionsTable)
        .innerJoin(departmentsTable, eq(departmentsTable.id, finalCompletionDecisionsTable.departmentId))
        .where(eq(finalCompletionDecisionsTable.id, decisionId))
        .limit(1);

      if (!decision) {
        res.status(404).json({ message: "Completion decision not found" });
        return;
      }
      if (decision.collegeId !== collegeId) {
        res.status(403).json({ message: "Forbidden: decision belongs to another college" });
        return;
      }
      if (decision.outcome !== "approved") {
        res.status(409).json({ message: "Only HOD-approved final completion decisions can be countersigned" });
        return;
      }
      if (decision.deanSignedAt) {
        res.status(409).json({ message: "Decision has already been countersigned by the Dean/Director" });
        return;
      }

      const { remarks } = req.body as { remarks?: string | null };
      const signedAt = new Date();
      await db.transaction(async (tx) => {
        await tx
          .update(finalCompletionDecisionsTable)
          .set({ deanSignedBy: req.user!.id, deanSignedAt: signedAt, deanRemarks: remarks ?? null })
          .where(eq(finalCompletionDecisionsTable.id, decisionId));

        await tx.insert(auditTable).values({
          tableName: "final_completion_decisions",
          recordId: String(decisionId),
          action: "UPDATE",
          performedById: req.user!.id,
          beforeState: { deanSignedAt: null },
          afterState: { deanSignedBy: req.user!.id, deanSignedAt: signedAt.toISOString() },
        });
      });

      res.json({ decisionId, deanSignedBy: req.user!.id, deanSignedAt: signedAt.toISOString(), deanRemarks: remarks ?? null });
    } catch (error) {
      req.log.error({ decisionId: req.params.decisionId, status: 500 }, "Error countersigning final completion");
      res.status(500).json({ message: "Internal server error" });
    }
  },
);

export default router;
