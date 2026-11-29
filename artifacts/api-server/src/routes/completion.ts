import { Router, type IRouter } from "express";
import { and, eq, desc, isNull } from "drizzle-orm";
import { db, studentsTable as students, usersTable as users, procedureLogsTable as logs,
  monthlyLogbookDecisionsTable as months, finalCompletionDecisionsTable as finals, procedureReviewCorrectionsTable as corrections, completionPolicyVersionsTable as versions, completionPolicyTargetsTable as targets, procedureTypesTable as types } from "@workspace/db";
import { requireAuth, requireDepartment, requireRole } from "../middlewares/auth.js";
import { departmentPolicy, reviewRoles } from "../lib/completion-policy.js";
import {studentCompletion} from "../lib/student-completion.js";
import {scheduleSchema} from "../lib/logbook-review-evidence.js";
import { z } from "zod";

const router: IRouter = Router();
router.use(requireAuth, requireDepartment);
router.get("/policy", async (req,res) => {
  const { sourceId, policy } = await departmentPolicy(req.user!.departmentId!);
  if (!policy) { res.json({ enrolled: false }); return; }
  const roles = await reviewRoles(sourceId);
  res.json({ enrolled: true, state: policy.state, version: policy.version, roles });
});

router.get("/catalogue", requireRole(["hod"]), async (req,res) => {
  const { sourceId, policy } = await departmentPolicy(req.user!.departmentId!);
  if (!policy || sourceId !== req.user!.departmentId) { res.status(403).json({message:"Outside permitted department or policy scope"}); return; }
  const items = await db.select().from(types).where(eq(types.departmentId,sourceId));
  const [saved] = await db.select().from(versions).where(and(eq(versions.departmentId,sourceId),eq(versions.state,"published"))).orderBy(desc(versions.version)).limit(1);
  const savedTargets = saved ? await db.select().from(targets).where(eq(targets.policyVersionId,saved.id)) : [];
  const rules = new Map(savedTargets.map(t=>[t.procedureTypeId,t]));
  res.json({ items:items.map(item=>{
    const rule=rules.get(item.id);
    return {...item,required:rule?.required??item.required,roles:rule?.acceptedRoles??[]};
  }), version:policy.version, state:policy.state, saved:saved && {cohort:saved.cohortKey,effectiveFrom:saved.effectiveFrom,schedule:saved.reviewSettings}, roles:await reviewRoles(sourceId) });
});
router.post("/policy/:version/suspend", requireRole(["hod"]), async (req, res) => {
  const version = Number(req.params.version);
  if (!Number.isSafeInteger(version) || version < 1) { res.status(400).json({message:"Invalid request"}); return; }
  const departmentId = req.user!.departmentId!;
  const { sourceId, policy } = await departmentPolicy(departmentId);
  if (departmentId !== sourceId || !policy) { res.status(403).json({message:"Outside permitted department or policy scope"}); return; }
  const result = await db.transaction(async tx => {
    const [selected] = await tx.select().from(versions).where(and(eq(versions.departmentId, departmentId), eq(versions.version, version))).for("update");
    if (!selected) return 404;
    if (selected.state === "suspended") return 409;
    const [latest] = await tx.select().from(versions).where(eq(versions.departmentId, departmentId)).orderBy(desc(versions.version)).limit(1);
    if (latest.version !== version) return 409;
    const inserted = await tx.insert(versions).values({ departmentId, version: version + 1, state: "suspended", createdBy: req.user!.id }).onConflictDoNothing().returning({id:versions.id});
    return inserted.length ? 200 : 409;
  });
  res.status(result).json({message: result === 200 ? "Reviews suspended" : result === 404 ? "Policy version not found" : "Reload policy settings"});
});
const publication = z.object({ resume:z.boolean().optional(), expectedVersion:z.number().int().positive(), cohort:z.string().trim().min(1).max(120),
  effectiveFrom:z.string().date(), schedule:scheduleSchema.optional(), targets:z.array(z.object({ id:z.number().int().positive(), required:z.number().int().nonnegative(), roles:z.array(z.string()).max(100) }).strict()).min(1) }).strict();

router.post("/policy", requireRole(["hod"]), async (req,res) => {
  const input = publication.safeParse(req.body);
  if (!input.success) { res.status(400).json({message:"Invalid policy"}); return; }
  const { sourceId, policy } = await departmentPolicy(req.user!.departmentId!);
  if (!policy || sourceId !== req.user!.departmentId) { res.status(403).json({message:"Outside permitted department or policy scope"}); return; }
  const roles = await reviewRoles(sourceId);
  const data = input.data;
  if(data.schedule && (data.effectiveFrom.slice(0,7) > data.schedule.endMonth || data.schedule.exemptMonths.some(m=>m<data.schedule!.startMonth||m>data.schedule!.endMonth))){
    res.status(400).json({message:"Review periods must fall inside the cohort schedule"});return;
  }
  const result = await db.transaction(async tx => {
    const [latest] = await tx.select().from(versions).where(eq(versions.departmentId,sourceId)).orderBy(desc(versions.version)).limit(1).for("update");
    if (latest?.version !== data.expectedVersion || (latest.state === "suspended") !== (data.resume === true)) return 409;
    const [pause] = await tx.select().from(versions).where(and(eq(versions.departmentId,sourceId),eq(versions.state,"suspended"))).orderBy(desc(versions.version)).limit(1);
    const existing = await tx.select({id:versions.id,version:versions.version}).from(versions).where(and(eq(versions.departmentId,sourceId),eq(versions.cohortKey,data.cohort)));
    for (const old of existing) {
      if (pause && old.version < pause.version) continue;
      const [signedMonth] = await tx.select({id:months.id}).from(months).where(eq(months.policyVersionId,old.id)).limit(1);
      const [signedFinal] = await tx.select({id:finals.id}).from(finals).where(eq(finals.policyVersionId,old.id)).limit(1);
      if (signedMonth || signedFinal) return 409;
    }
    const items = await tx.select().from(types).where(eq(types.departmentId,sourceId)).for("share");
    const byId = new Map(items.map(i=>[i.id,i]));
    if (new Set(items.map(i=>JSON.stringify([i.group,i.name]))).size !== items.length) return 400;
    if (new Set(data.targets.map(t=>t.id)).size !== items.length || data.targets.length !== items.length ||
      !data.targets.some(t=>t.required>0) || data.targets.some(t=>!byId.has(t.id) || (t.required>0 && !t.roles.length) || t.roles.some(role=>!roles.includes(role)))) return 400;
    const [version] = await tx.insert(versions).values({departmentId:sourceId,version:latest.version+1,state:"published",cohortKey:data.cohort,
      effectiveFrom:data.effectiveFrom,reviewSettings:data.schedule ?? {},createdBy:req.user!.id,publishedAt:new Date()}).onConflictDoNothing().returning();
    if (!version) return 409;
    await tx.insert(targets).values(data.targets.map(t=>({policyVersionId:version.id, targetKey:String(t.id), procedureTypeId:t.id,
      groupSnapshot:byId.get(t.id)!.group,nameSnapshot:byId.get(t.id)!.name,required:t.required,acceptedRoles:t.roles})));
    return 200;
  });
  res.status(result).json({message:result===200?"Published":result===409?"Policy changed or cohort already assigned":"Check the procedure targets and roles"});
});

router.get("/students/:id", async (req,res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id<1) { res.status(400).json({message:"Invalid request"}); return; }
  const [student] = await db.select({userId:students.userId,mentorId:students.mentorId,batch:students.batch,departmentId:users.departmentId})
    .from(students).innerJoin(users,eq(users.id,students.userId)).where(eq(students.id,id));
  if (!student) { res.status(404).json({message:"Resident not found"}); return; }
  const actor = req.user!;
  if (actor.departmentId !== student.departmentId || !(actor.role==="hod" || actor.role==="student" && actor.id===student.userId || actor.role==="professor" && actor.id===student.mentorId)) {
    res.status(403).json({message:"Outside resident scope"}); return;
  }
  const {sourceId,policy} = await departmentPolicy(actor.departmentId!);
  if (!policy) { res.json({enrolled:false}); return; }
  const [bound] = await db.select().from(versions).where(and(eq(versions.departmentId,sourceId),eq(versions.cohortKey,student.batch),eq(versions.state,"published"))).orderBy(desc(versions.version)).limit(1);
  if (!bound?.effectiveFrom) { res.json({enrolled:true,configured:false}); return; }
  res.json({enrolled:true,version:bound.version,...await studentCompletion(db,id,bound.id,bound.effectiveFrom,typeof bound.reviewSettings.endMonth==="string"?bound.reviewSettings.endMonth+"-31":undefined)});
});
router.post("/procedures/:id/confirm-role",requireRole(["professor","hod"]),async(req,res)=>{
  const id=Number(req.params.id);
  const input=z.object({role:z.string().min(1),expectedReviewedAt:z.string().datetime().nullable()}).strict().safeParse(req.body);
  if(!Number.isSafeInteger(id)||id<1||!input.success){res.status(400).json({message:"Invalid request"});return;}
  const actor=req.user!;
  const {sourceId,policy}=await departmentPolicy(actor.departmentId!);
  if(!policy || policy.state==="suspended"){res.status(403).json({message:"Outside permitted department or policy scope"});return;}
  if(!(await reviewRoles(sourceId)).includes(input.data.role)){res.status(400).json({message:"Invalid request"});return;}
  const result=await db.transaction(async tx=>{
    const [row]=await tx.select({supervisor:logs.supervisorId,dept:users.departmentId,batch:students.batch,date:logs.date,status:logs.status,
      reviewer:logs.reviewedBy,at:logs.reviewedAt,role:logs.facultyVerifiedLevel}).from(logs)
      .innerJoin(students,eq(students.id,logs.studentId)).innerJoin(users,eq(users.id,students.userId))
      .where(and(eq(logs.id,id),isNull(logs.deletedAt))).for("update");
    if(!row)return 404;
    if(row.dept!==actor.departmentId || actor.role==="professor"&&row.supervisor!==actor.id)return 403;
    const [bound]=await tx.select().from(versions).where(and(eq(versions.departmentId,sourceId),eq(versions.cohortKey,row.batch),eq(versions.state,"published"))).orderBy(desc(versions.version)).limit(1);
    const [pause]=await tx.select().from(versions).where(and(eq(versions.departmentId,sourceId),eq(versions.state,"suspended"))).orderBy(desc(versions.version)).limit(1);
    if(pause && (!bound || bound.version<pause.version))return 403;
    if(bound?.reviewSettings.allowRoleCorrection!==true || !bound.effectiveFrom || row.date<bound.effectiveFrom)return 403;
    if(row.status!=="verified"||row.role&&row.reviewer&&row.at||(row.at?.toISOString()??null)!==input.data.expectedReviewedAt)return 409;
    await tx.insert(corrections).values({procedureLogId:id,reviewerId:actor.id,confirmedRole:input.data.role,priorStatus:row.status,
      priorReviewer:row.reviewer,priorRole:row.role,priorReviewedAt:row.at});
    await tx.update(logs).set({facultyVerifiedLevel:input.data.role,reviewedBy:actor.id,reviewedAt:new Date()}).where(eq(logs.id,id));
    return 200;
  });
  res.status(result).json({message:result===200?"Role confirmed":result===409?"Review changed":result===404?"Procedure not found":"Outside permitted review scope"});
});
export default router;
