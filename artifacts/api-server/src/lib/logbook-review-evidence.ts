import {createHash} from "node:crypto";
import {sql} from "drizzle-orm";
import {db} from "@workspace/db";
import {z} from "zod";

export type ReviewTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const sources = {
  cases: ["case_logs","date"], procedures: ["procedure_logs","date"], academics: ["academic_logs","date"],
  assessments:["assessments","date"], conferences:["conferences","date"], certifications:["certifications","issue_date"],
  appraisals:["appraisals","appraisal_date"], postings:["postings","start_date"], thesis:["research","submission_date"],
} as const;
export const modules = Object.keys(sources) as [keyof typeof sources,...(keyof typeof sources)[]];
export const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
export const scheduleSchema = z.object({
  allowRoleCorrection:z.boolean().optional(),
  startMonth:z.string().regex(monthPattern),endMonth:z.string().regex(monthPattern),timezone:z.literal("Asia/Kolkata"),
  coverage:z.array(z.enum(modules)).nonempty(),emptyMonths:z.enum(["allow_review","require_entries"]),
  monthlySigner:z.literal("assigned_mentor"),finalSigner:z.literal("department_hod"),
  exemptMonths:z.array(z.string().regex(monthPattern)), mandatoryEvidence:z.array(z.enum(modules)),
}).strict().refine(s=>s.startMonth<=s.endMonth && Number(s.endMonth.slice(0,4))-Number(s.startMonth.slice(0,4))<=10 &&
  s.mandatoryEvidence.every(m=>s.coverage.includes(m)) && new Set(s.coverage).size===s.coverage.length);
export function digest(value:unknown) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
export function nextMonth(month:string) {
  const [year,m] = month.split("-").map(Number);
  return m===12 ? String(year+1)+"-01" : String(year)+"-"+String(m+1).padStart(2,"0");
}
export function currentMonth() {
  const parts = new Intl.DateTimeFormat("en", {timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).formatToParts(new Date());
  return parts.find(p=>p.type==="year")!.value+"-"+parts.find(p=>p.type==="month")!.value;
}
export type Member = {section:string;id:string;revision:number;activity:string|null;created:string|null};
export async function collectMembers(tx:ReviewTransaction, studentId:number, section:keyof typeof sources, month:string) {
  const [table,field] = sources[section];
  const start=month+"-01", end=nextMonth(month)+"-01";
  const date=sql.raw("r."+field+"::date");
  const active = section==="cases" || section==="procedures" ? sql`and r.deleted_at is null` : sql``;
  const interval = section==="postings" ? sql`r.start_date::date < ${end}::date and r.end_date::date >= ${start}::date` :
    section==="thesis" ? sql`exists (select 1 from unnest(array[r.protocol_submission_date,r.iec_clearance_date,r.data_collection_start_date,r.data_collection_end_date,r.submission_date]) v where v >= ${start} and v < ${end})` :
    sql`(${date} >= ${start}::date and ${date} < ${end}::date) or ${date} is null`;
  if(section==="thesis"){
    const milestones=await tx.execute(sql`select 'thesis' as section, r.id::text || '/' || d.kind as id,r.review_revision as revision,d.day as activity,null::text as created
      from research r cross join lateral (values ('protocol',r.protocol_submission_date),('clearance',r.iec_clearance_date),('collection_start',r.data_collection_start_date),('collection_end',r.data_collection_end_date),('submission',r.submission_date)) d(kind,day)
      where r.student_id=${studentId} and d.day >= ${start} and d.day < ${end} order by r.id,d.kind`);
    return milestones.rows as unknown as Member[];
  }
  const result=await tx.execute(sql`select ${section}::text as section, r.id::text, r.review_revision as revision,
    ${date}::text as activity, r.created_at::text as created from ${sql.identifier(table)} r
    where r.student_id=${studentId} ${active} and (${interval}) order by r.id`);
  const rows=result.rows as unknown as Member[];
  if(section==="postings"){
    const files=await tx.execute(sql`select 'posting_attachments' as section,a.id::text,a.review_revision as revision,
      p.start_date as activity,a.created_at::text as created from posting_attachments a join postings p on p.id=a.posting_id
      where p.student_id=${studentId} and p.start_date < ${end} and p.end_date >= ${start} order by a.id`);
    rows.push(...files.rows as unknown as Member[]);
  }
  return rows;
}
