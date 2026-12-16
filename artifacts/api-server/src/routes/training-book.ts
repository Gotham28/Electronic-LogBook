import { Router, type Request, type Response, type RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { bookById, bookInput, postingReportSchema } from "@workspace/api-zod";
import { z } from "zod";
import { requireAuth, requireDepartment, requireRole } from "../middlewares/auth.js";
import { rejectExpiredResidentWrite } from "../middlewares/subscription-expiry.js";
import { getDepartmentFeatures } from "../lib/department-features.js";
import { trainingBookBound } from "../lib/training-book.js";

const router = Router();
type Actor = NonNullable<Request["user"]>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Row = {
  id: number;
  student_id: number;
  user_id: number;
  department_id: number;
  reviewer_id: number;
  section: string;
  status: string;
  revision: number;
  finished: boolean;
};
class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function check(condition: unknown, status = 403, message = "Access denied"): asserts condition {
  if (!condition) throw new Problem(status, message);
}
function id(value: unknown) {
  const n = Number(value);
  check(Number.isSafeInteger(n) && n > 0 && n <= 2147483647, 400, "Invalid record number");
  return n;
}
// Never forward database exception details or request bodies to logs.
function guarded(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof Problem) {
        res.status(e.status).json({ message: e.message });
        return;
      }
      const err = e as { code?: string; cause?: { code?: string } };
      if ((err.cause?.code ?? err.code) === "23505") {
        res.status(409).json({ message: "A record for this period already exists" });
        return;
      }
      req.log?.error({ status: 500 }, "Training register request failed");
      res.status(500).json({ message: "Could not process the training register" });
    }
  };
}
router.use(requireAuth, requireDepartment, requireRole(["student", "professor", "hod"]));
router.use((req, res, next) =>
  guarded(async () => {
    const { features, configSourceId } = await getDepartmentFeatures(req.user!.departmentId!);
    check(features.trainingBook === true && (await trainingBookBound(configSourceId, req.user!.departmentId!)));
    next();
  })(req, res, next),
);

async function owned(tx: Tx, actor: Actor, key: number) {
  const row = (
    await tx.execute(sql`SELECT e.id,e.department_id,e.reviewer_id,e.student_id,e.section,e.status,e.revision,
    u.id AS user_id, (e.fields->>'end' <= to_char(now() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD')) AS finished
    FROM training_entries e JOIN students s ON e.student_id=s.id JOIN users u ON s.user_id=u.id
    WHERE e.id=${key} AND u.department_id=e.department_id AND u.role='student' FOR UPDATE OF e`)
  ).rows[0] as unknown as Row;
  check(row, 404, "Record not found");
  check(
    actor.departmentId === row.department_id &&
      (actor.role === "hod" ||
        (actor.role === "student" ? row.user_id === actor.id : row.reviewer_id === actor.id)),
  );
  return row;
}
router.get(
  "/overview",
  guarded(async (req, res) => {
    const actor = req.user!,
      dept = actor.departmentId!;
    const staff = (
      await db.execute(sql`SELECT id,full_name AS name,role FROM users WHERE department_id=${dept}
    AND status='approved' AND role IN ('hod','professor') ORDER BY full_name`)
    ).rows;
    if (actor.role === "student") {
      const profile = (
        await db.execute(sql`SELECT u.full_name AS name,s.batch,s.date_of_joining AS joined,
      s.registration_number AS registration,s.mentor_id AS "mentorId",g.full_name AS guide,c.name AS college
      FROM students s JOIN users u ON u.id=s.user_id JOIN departments d ON d.id=u.department_id
      JOIN colleges c ON c.id=d.college_id LEFT JOIN users g ON g.id=s.mentor_id AND g.department_id=d.id
      WHERE u.id=${actor.id} AND d.id=${dept}`)
      ).rows[0];
      check(profile, 404, "Student profile not found");
      res.json({ staff, profile, residents: [] });
      return;
    }
    const residents = (
      await db.execute(sql`SELECT s.id,u.full_name AS name,u.role FROM students s JOIN users u ON u.id=s.user_id
    WHERE u.department_id=${dept} AND u.status='approved' AND u.role='student'
    AND ${actor.role === "hod" ? sql`true` : sql`s.mentor_id=${actor.id}`} ORDER BY u.full_name`)
    ).rows;
    res.json({ staff, profile: null, residents });
  }),
);

// Paginate the minimal projection. Identifiers and reports are deliberately separate.
const listEntries = guarded(async (req, res) => {
  const actor = req.user!;
  const scope =
    actor.role === "student"
      ? sql`u.id=${actor.id}`
      : actor.role === "professor"
        ? sql`e.reviewer_id=${actor.id}`
        : sql`true`;
  const before = req.query.before ? id(req.query.before) : 2147483647;
  const section = String(req.query.section ?? "");
  const status = String(req.query.status ?? "");
  const search = req.method === "POST" ? String(req.body?.search ?? "").trim() : "";
  check(
    (!section || bookById(section)) &&
      (!status || ["pending", "verified", "returned"].includes(status)) &&
      search.length <= 120,
    400,
    "Invalid register filter",
  );
  const access = sql`e.department_id=${actor.departmentId!} AND u.department_id=e.department_id AND u.role='student' AND ${scope}`;
  if (req.query.counts === "1") {
    const counts = await db.execute(sql`SELECT e.section,e.status,count(*)::int AS total FROM training_entries e
      JOIN students s ON e.student_id=s.id JOIN users u ON u.id=s.user_id WHERE ${access} GROUP BY e.section,e.status`);
    res.json(counts.rows);
    return;
  }
  const filter = sql`${section ? sql`AND e.section=${section}` : sql``}
    ${status ? sql`AND e.status=${status}` : sql``}
    ${search ? sql`AND strpos(lower(concat_ws(' ',u.full_name,e.section,e.entry_date::text,e.fields::text)),lower(${search}))>0` : sql``}`;
  const rows = (
    await db.execute(sql`SELECT e.id,e.section,e.student_id AS "studentId",u.full_name AS resident,
    e.entry_date::text AS date,e.fields AS values,e.posting_id AS "postingId",e.status,e.note,e.revision,
    e.reviewer_id AS "reviewerId",f.full_name AS reviewer,v.full_name AS "signedBy",e.signed_at AS "signedAt",
    EXISTS(SELECT 1 FROM training_images p WHERE p.entry_id=e.id) AS "hasPhoto"
    FROM training_entries e JOIN students s ON e.student_id=s.id JOIN users u ON u.id=s.user_id
    JOIN users f ON f.id=e.reviewer_id LEFT JOIN users v ON v.id=e.signed_by
    WHERE ${access} ${filter} AND e.id<${before} ORDER BY e.id DESC LIMIT 100`)
  ).rows;
  res.json(rows);
});
router.get("/entries", listEntries);
router.post("/search", listEntries);
router.get(
  "/entries/:entryId/:part",
  guarded(async (req, res) => {
    const result = await db.transaction(async (tx) => {
      const row = await owned(tx, req.user!, id(req.params.entryId));
      if (req.params.part === "report") {
        check(req.user!.role !== "student");
        const report = (
          await tx.execute(sql`SELECT author_id, ratings, remarks, submitted_at AS "submittedAt"
        FROM training_posting_reports WHERE posting_id=${row.id}`)
        ).rows[0];
        check(report, 404, "Report not found");
        check(req.user!.role === "hod" || report.author_id === req.user!.id);
        return report;
      }
      if (req.params.part === "image") {
        const item = (await tx.execute(sql`SELECT jpeg FROM training_images WHERE entry_id=${row.id}`)).rows[0];
        check(item, 404, "Image not found");
        return item;
      }
      check(req.params.part === "identifiers", 404, "Unknown resource");
      const item = (
        await tx.execute(sql`SELECT patient_name AS "patientName",ip_number AS "ipNumber"
      FROM training_identifiers WHERE entry_id=${row.id}`)
      ).rows[0];
      check(item, 404, "Reference not found");
      return item;
    });
    res.json(result);
  }),
);

const save = guarded(async (req, res) => {
  const actor = req.user!,
    dept = actor.departmentId!;
  const parsed = bookInput.safeParse(req.body);
  check(parsed.success, 400, "Check the required register fields");
  const input = parsed.data,
    section = bookById(input.section)!;
  check(
    section.staff
      ? actor.role !== "student" && input.studentId && !input.reviewerId
      : actor.role === "student" && input.reviewerId && !input.studentId,
  );
  if (rejectExpiredResidentWrite(req, res)) return;
  const result = await db.transaction(async (tx) => {
    const existing = req.params.entryId ? await owned(tx, actor, id(req.params.entryId)) : null;
    if (existing) {
      check(existing.section === section.id && existing.user_id === actor.id && !section.staff);
      check(
        existing.status !== "verified" && existing.revision === Number(req.headers["if-match"]),
        409,
        "Record changed. Reload to edit.",
      );
    }
    const person = (
      await tx.execute(sql`SELECT s.id,s.mentor_id FROM students s JOIN users u ON u.id=s.user_id
      WHERE u.department_id=${dept} AND u.role='student' AND u.status='approved'
      AND ${section.staff ? sql`s.id=${id(input.studentId)}` : sql`u.id=${actor.id}`}`)
    ).rows[0];
    check(person, 404, "Student profile not found");
    const studentId = Number(person.id),
      reviewerId = section.staff ? actor.id : id(input.reviewerId);
    const staff = (
      await tx.execute(sql`SELECT role FROM users WHERE id=${reviewerId}
      AND role IN ('hod','professor') AND status='approved' AND department_id=${dept}`)
    ).rows[0];
    check(staff && (section.signer !== "HOD" || staff.role === "hod"));
    if (section.staff || section.signer === "Guide")
      check(staff.role === "hod" || reviewerId === person.mentor_id);
    if (input.postingId) {
      const posting = await owned(tx, actor, id(input.postingId));
      check(posting.student_id === studentId && bookById(posting.section)?.posting, 400, "Select your posting");
    }
    const values = JSON.stringify(input.values);
    const entryId =
      existing?.id ??
      Number(
        (
          await tx.execute(sql`INSERT INTO training_entries
      (department_id,student_id,reviewer_id,section,entry_date,fields,posting_id,status,signed_by,signed_at)
      VALUES (${dept},${studentId},${reviewerId},${section.id},${input.date},${values}::jsonb,${input.postingId ?? null},
        ${section.staff ? "verified" : "pending"},${section.staff ? actor.id : null},${section.staff ? sql`now()` : sql`NULL`}) RETURNING id`)
        ).rows[0].id,
      );
    if (existing) {
      await tx.execute(sql`UPDATE training_entries SET entry_date=${input.date},fields=${values}::jsonb,
        posting_id=${input.postingId ?? null}, reviewer_id=${reviewerId},status='pending', signed_by=NULL,
        signed_at=NULL,note=NULL,revision=revision+1 WHERE id=${entryId}`);
    }
    if (input.ipNumber)
      await tx.execute(sql`INSERT INTO training_identifiers(entry_id,patient_name,ip_number)
      VALUES(${entryId},${input.patientName ?? null},${input.ipNumber}) ON CONFLICT(entry_id)
      DO UPDATE SET patient_name=EXCLUDED.patient_name, ip_number=EXCLUDED.ip_number`);
    if (input.photo) {
      const data = Buffer.from(input.photo.split(",")[1], "base64");
      check(data.length > 32 && data.readUInt16BE(data.length - 2) === 0xffd9, 400, "Invalid photo");
      await tx.execute(sql`INSERT INTO training_images(entry_id,jpeg) VALUES(${entryId},${input.photo})
        ON CONFLICT(entry_id) DO UPDATE SET jpeg=EXCLUDED.jpeg`);
    }
    return { id: entryId };
  });
  res.json(result);
});
router.post("/entries", save);
router.patch("/entries/:entryId", save);

const decision = z
  .object({
    revision: z.number().int().positive(),
    verify: z.boolean(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
router.post(
  "/entries/:entryId/review",
  requireRole(["professor", "hod"]),
  guarded(async (req, res) => {
    const parsed = decision.safeParse(req.body);
    check(parsed.success, 400, "Invalid decision");
    const { verify, note, revision } = parsed.data;
    check(verify || note, 400, "Include a correction");
    const result = await db.transaction(async (tx) => {
      const row = await owned(tx, req.user!, id(req.params.entryId));
      check(row.status === "pending" && row.revision === revision, 409, "Entry already changed");
      await tx.execute(sql`UPDATE training_entries SET status=${verify ? "verified" : "returned"},note=${verify ? null : note},
      signed_by=${req.user!.id},signed_at=now(),revision=revision+1 WHERE id=${row.id}`);
      return { id: row.id };
    });
    res.json(result);
  }),
);

router.post(
  "/entries/:entryId/report",
  requireRole(["professor", "hod"]),
  guarded(async (req, res) => {
    const parsed = postingReportSchema.safeParse(req.body);
    check(parsed.success, 400, "Complete all ratings and remarks");
    const result = await db.transaction(async (tx) => {
      const row = await owned(tx, req.user!, id(req.params.entryId));
      check(row.reviewer_id === req.user!.id);
      check(
        bookById(row.section)?.posting && row.status === "verified" && row.finished,
        409,
        "A completed verified posting is required",
      );
      await tx.execute(sql`INSERT INTO training_posting_reports(posting_id,author_id,ratings,remarks)
      VALUES(${row.id},${req.user!.id},${JSON.stringify(parsed.data.ratings)}::jsonb,${parsed.data.remarks})`);
      return { id: row.id };
    });
    res.json(result);
  }),
);
export default router;
