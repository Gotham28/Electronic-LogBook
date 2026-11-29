import {and,eq,gte,isNull,lte} from "drizzle-orm";
import {db, completionPolicyTargetsTable as targets, procedureLogsTable as logs} from "@workspace/db";
import {calculateProcedureCompletion} from "./procedure-completion.js";
export async function studentCompletion(tx:Pick<typeof db,"select">, id:number, versionId:number, effectiveFrom:string, end?:string) {
  const rules = await tx.select({targetKey:targets.targetKey,procedureTypeId:targets.procedureTypeId,group:targets.groupSnapshot,name:targets.nameSnapshot,
    required:targets.required,acceptedRoles:targets.acceptedRoles}).from(targets).where(eq(targets.policyVersionId,versionId));
  const entries = await tx.select({procedureTypeId:logs.procedureTypeId,group:logs.procedureGroup,name:logs.procedureName,status:logs.status,
    reviewerId:logs.reviewedBy,reviewedAt:logs.reviewedAt,confirmedRole:logs.facultyVerifiedLevel}).from(logs)
    .where(and(eq(logs.studentId,id),isNull(logs.deletedAt),gte(logs.date,effectiveFrom), end ? lte(logs.date,end) : undefined));
  return calculateProcedureCompletion(rules,entries.map(e=>({...e,deleted:false,reviewerId:e.reviewedAt?e.reviewerId:null})));
}
