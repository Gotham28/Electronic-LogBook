import {and,desc,eq,inArray,isNull} from "drizzle-orm";
import {db,completionPolicyVersionsTable as versions,completionPolicyTargetsTable as targets,procedureLogsTable as logs,studentsTable,usersTable} from "@workspace/db";
import {departmentPolicy} from "./completion-policy.js";
import {calculateProcedureCompletion} from "./procedure-completion.js";

export async function departmentCompletion(departmentId:number,studentIds:number[]){
  const {policy,sourceId}=await departmentPolicy(departmentId);
  if(!policy)return null;
  const results=new Map<number,ReturnType<typeof calculateProcedureCompletion>>();
  if(!studentIds.length)return results;
  const roster=await db.select({id:studentsTable.id,batch:studentsTable.batch}).from(studentsTable)
    .innerJoin(usersTable,eq(usersTable.id,studentsTable.userId)).where(and(eq(usersTable.departmentId,departmentId),inArray(studentsTable.id,studentIds)));
  if(!roster.length)return results;
  const policies=await db.select().from(versions).where(and(eq(versions.departmentId,sourceId),eq(versions.state,"published"))).orderBy(desc(versions.version));
  if(!policies.length)return results;
  const rules=await db.select({version:targets.policyVersionId,targetKey:targets.targetKey,procedureTypeId:targets.procedureTypeId,group:targets.groupSnapshot,
    name:targets.nameSnapshot,required:targets.required,acceptedRoles:targets.acceptedRoles}).from(targets).where(inArray(targets.policyVersionId,policies.map(p=>p.id)));
  const evidence=await db.select({id:logs.studentId,date:logs.date,procedureTypeId:logs.procedureTypeId,group:logs.procedureGroup,name:logs.procedureName,
    status:logs.status,reviewerId:logs.reviewedBy,reviewedAt:logs.reviewedAt,confirmedRole:logs.facultyVerifiedLevel}).from(logs)
    .where(and(inArray(logs.studentId,roster.map(s=>s.id)),isNull(logs.deletedAt)));
  for(const student of roster){
    const v=policies.find(p=>p.cohortKey===student.batch);
    if(!v?.effectiveFrom)continue;
    const end=typeof v.reviewSettings.endMonth==="string"?v.reviewSettings.endMonth+"-31":null;
    results.set(student.id,calculateProcedureCompletion(rules.filter(r=>r.version===v.id),evidence.filter(e=>e.id===student.id&&e.date>=v.effectiveFrom!&&(!end||e.date<=end))
      .map(e=>({...e,deleted:false,reviewerId:e.reviewedAt?e.reviewerId:null}))));
  }
  return results;
}
