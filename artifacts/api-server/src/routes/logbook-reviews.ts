import {Router, type IRouter} from "express";
import {and,desc,eq,sql} from "drizzle-orm";
import {db, studentsTable as students, usersTable as users, departmentsTable as departments,
  completionPolicyVersionsTable as policies, monthlyLogbookDecisionsTable as monthly, finalCompletionDecisionsTable as final} from "@workspace/db";
import {requireAuth,requireDepartment} from "../middlewares/auth.js";
import {collectMembers,currentMonth,digest,monthPattern,nextMonth,scheduleSchema} from "../lib/logbook-review-evidence.js";
import {studentCompletion} from "../lib/student-completion.js";
import {z} from "zod";

const router:IRouter=Router();
const input=z.object({outcome:z.enum(["reviewed","approved","changes_requested"]),issues:z.array(z.enum(["missing_evidence","correction_required"])).max(2),
  references:z.record(z.string(),z.string().max(200)).optional(), expectedToken:z.string().length(64), requestKey:z.string().uuid()}).strict();
class ReviewError extends Error { constructor(readonly code:number,message:string){ super(message); } }
router.all(["/students/:id/reviews","/students/:id/reviews/:period"],requireAuth,requireDepartment,async(req,res)=>{
  const actor=req.user!, id=Number(req.params.id), period=String(req.params.period??"final"), write=req.method==="POST";
  if(!write && req.method!=="GET"){res.status(405).json({message:"Method not allowed"});return;}
  if(!Number.isSafeInteger(id)||id<1||period!=="final"&&!monthPattern.test(period)){res.status(400).json({message:"Invalid request"});return;}
  const parsed=input.safeParse(req.body);
  if(write && (!parsed.success || !req.params.period)){res.status(400).json({message:"Invalid review decision"});return;}
  const decision=write && parsed.success ? parsed.data : undefined;
  try{
    const body=await db.transaction(async tx=>{
      const [s]=await tx.select({userId:students.userId,batch:students.batch,guide:students.mentorId,dept:users.departmentId,source:departments.configSourceDepartmentId})
        .from(students).innerJoin(users,eq(users.id,students.userId)).innerJoin(departments,eq(departments.id,users.departmentId)).where(eq(students.id,id));
      if(!s) throw new ReviewError(404,"Resident not found");
      const guide=(actor.role==="professor"||actor.role==="hod")&&actor.id===s.guide;
      if(s.dept!==actor.departmentId || !(guide||actor.role==="hod"||actor.role==="student"&&actor.id===s.userId)) throw new ReviewError(403,"Outside resident scope");
      if(write && (period==="final"?actor.role!=="hod":!guide)) throw new ReviewError(403,"Signer not authorised");
      const source=s.source??s.dept!;
      const versions=await tx.select().from(policies).where(eq(policies.departmentId,source)).orderBy(desc(policies.version));
      if(!versions.length) throw new ReviewError(403,"Department is not enrolled");
      const bound=versions.find(v=>v.state==="published"&&v.cohortKey===s.batch);
      const schedule=scheduleSchema.safeParse(bound?.reviewSettings);
      // A print token covers every displayed section even when it falls outside the signed schedule.
      // Use row versions only; no clinical text enters the token or query result.
      let printToken:string|undefined;
      if(req.query.print==="1" && !write && actor.role==="student"){
        const stamps=[];
        for(const table of ["case_logs","procedure_logs","clinical_work_logs","academic_logs","postings","assessments","research","certifications","appraisals"]){
          const list=await tx.execute(sql`select id::text,xmin::text from ${sql.identifier(table)} where student_id=${id} order by id`);
          stamps.push(list.rows);
        }
        const metadata=await tx.execute(sql`select s.xmin::text as profile,u.xmin::text as resident,d.xmin::text as department,c.xmin::text as college
          from students s join users u on u.id=s.user_id join departments d on d.id=u.department_id join colleges c on c.id=d.college_id where s.id=${id}`);
        const staff=await tx.execute(sql`select id,xmin::text from users where department_id=${s.dept} order by id`);
        const files=await tx.execute(sql`select a.id,a.xmin::text from posting_attachments a join postings p on p.id=a.posting_id where p.student_id=${id} order by a.id`);
        printToken=digest([versions,stamps,metadata.rows,staff.rows,files.rows]);
      }
      if(!bound?.effectiveFrom || !schedule.success){
        if(write) throw new ReviewError(409,"Review coverage not configured");
        return {configured:false,printToken,status:"Review coverage not configured"};
      }
      const policy=schedule.data, suspended=versions.some(v=>v.state==="suspended" && v.version>bound.version);
      if(write && suspended) throw new ReviewError(409,"Reviews suspended");
      if(write) await tx.execute(sql`select pg_advisory_xact_lock(${id}, 401)`);
      const history=await tx.select().from(monthly).where(and(eq(monthly.studentId,id),eq(monthly.departmentId,s.dept!))).orderBy(desc(monthly.id));
      const decisions=await tx.select().from(final).where(and(eq(final.studentId,id),eq(final.departmentId,s.dept!))).orderBy(desc(final.id));
      if(decision){
        const previous=(period==="final"?decisions:history).find(h=>h.requestKey===decision.requestKey);
        if(previous){
          if(previous.signerId!==actor.id || previous.outcome!==decision.outcome || previous.evidenceToken!==decision.expectedToken ||
            ("period" in previous && previous.period!==period) || JSON.stringify(previous.issues)!==JSON.stringify(decision.issues) || ("references" in previous && digest(Object.entries(previous.references).sort())!==digest(Object.entries(decision.references??{}).sort())))
            throw new ReviewError(409,"Request key already used");
          return {id:previous.id,outcome:previous.outcome};
        }
      }
      const today=currentMonth();
      const months:Array<{month:string;members:Awaited<ReturnType<typeof collectMembers>>;token:string;preview:string;prior:typeof monthly.$inferSelect|undefined;current:boolean;gaps:boolean;status:string}>=[];
      for(let month=policy.startMonth;month<=policy.endMonth && month<=today;month=nextMonth(month)){
        if(policy.exemptMonths.includes(month))continue;
        const members=(await Promise.all(policy.coverage.map(section=>collectMembers(tx,id,section,month)))).flat();
        const token=digest([id,month,bound.id,s.guide,members]);
        const prior=history.find(h=>h.period===month);
        const current=prior?.manifestDigest===token;
        const gaps=members.some(m=>!m.activity) || !members.length&&policy.emptyMonths==="require_entries";
        months.push({month,members,token,preview:digest([token,prior?.id]),prior,current,gaps,status:month===today?"Open":!prior?"Awaiting review":!current?"Changed since review":prior.outcome});
      }
      if(period!=="final"){
        const m=months.find(m=>m.month===period);
        if(!m) throw new ReviewError(404,"Review period not found");
        if(!decision) return {configured:true,...m,coverage:policy.coverage,gaps:m.gaps?["Monthly activity evidence outstanding"]:[],history:history.filter(h=>h.period===period),canSign:guide&&!suspended&&period<today};
        if(decision.expectedToken!==m.preview || period>=today) throw new ReviewError(409,"Review period changed or open");
        if(decision.outcome==="approved" || decision.outcome==="reviewed" && (m.gaps || decision.issues.length) || decision.outcome==="changes_requested"&&!decision.issues.length) throw new ReviewError(400,"Invalid monthly outcome");
        const [row]=await tx.insert(monthly).values({studentId:id,departmentId:s.dept!,policyVersionId:bound.id,signerId:actor.id,period,sequence:(m.prior?.sequence??0)+1,
          priorDecisionId:m.prior?.id,outcome:decision.outcome,issues:decision.issues,requestKey:decision.requestKey,evidenceToken:m.preview,manifestDigest:m.token,members:m.members}).returning({id:monthly.id,outcome:monthly.outcome});
        return row;
      }
      const progress=await studentCompletion(tx,id,bound.id,bound.effectiveFrom,policy.endMonth+"-31");
      const gaps:string[]=[];
      if(!policy.mandatoryEvidence.length) gaps.push("Final evidence requirements have not been configured");
      if(policy.endMonth>=today) gaps.push("Training period is open");
      if(!progress.summary||progress.summary.remainingTotal) gaps.push("Procedure targets outstanding");
      if(!months.length || months.some(m=>m.status!=="reviewed"||m.gaps||m.prior?.issues.length)) gaps.push("Monthly evidence outstanding");
      for(const section of policy.mandatoryEvidence) if(!months.some(m=>m.members.some(r=>r.section===section))) gaps.push("Missing evidence: "+section);
      const evidenceOptions=Object.fromEntries(policy.mandatoryEvidence.map(section=>[section,[...new Set(months.flatMap(m=>m.members.filter(r=>r.section===section).map(r=>r.id)))]]));
      const token=digest([id,bound.id,months.map(m=>[m.token,m.prior?.id]),progress,gaps]);
      const last=decisions[0], preview=digest([token,last?.id]);
      if(!decision) return {configured:true,printToken,months:months.map(m=>({month:m.month,status:m.status,signerId:m.prior?.signerId,date:m.prior?.decidedAt})),
        progress,gaps,preview,evidenceOptions,version:bound.version,canSign:actor.role==="hod"&&!suspended,
        status:suspended?"Suspended":gaps.length?"Interim":last?.manifestDigest===token?last.outcome:"Awaiting final review",
        currentDecision:!suspended&&!gaps.length&&last?.manifestDigest===token?last:null,history:decisions};
      if(decision.expectedToken!==preview || decision.outcome==="approved" && (gaps.length || decision.issues.length)) throw new ReviewError(409,"Evidence changed or outstanding");
      if(decision.outcome==="approved" && policy.mandatoryEvidence.some(section=>!evidenceOptions[section].includes(decision.references?.[section]??"")))throw new ReviewError(400,"Select reviewed evidence for every mandatory section");
      if(Object.entries(decision.references??{}).some(([section,ref])=>!Object.hasOwn(evidenceOptions,section)||!evidenceOptions[section].includes(ref)))throw new ReviewError(400,"Invalid evidence reference");
      if(decision.outcome==="reviewed" || decision.outcome==="changes_requested"&&!decision.issues.length) throw new ReviewError(400,"Invalid final outcome");
      const [row]=await tx.insert(final).values({studentId:id,departmentId:s.dept!,policyVersionId:bound.id,signerId:actor.id,priorDecisionId:last?.id,
        outcome:decision.outcome,references:decision.references??{},issues:decision.issues,requestKey:decision.requestKey,evidenceToken:preview,manifestDigest:token}).returning({id:final.id,outcome:final.outcome});
      return row;
    },{isolationLevel:write?"serializable":"repeatable read"});
    res.json(body);
  }catch(e){
    const conflict=["40001","23505"].includes((e as {cause?:{code?:string}}).cause?.code??"");
    res.status(e instanceof ReviewError?e.code:conflict?409:500).json({message:e instanceof ReviewError?e.message:conflict?"Evidence changed. Reload the review.":"Could not load or save review"});
  }
});
export default router;
