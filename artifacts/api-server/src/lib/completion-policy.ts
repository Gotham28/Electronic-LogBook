import { db, completionPolicyVersionsTable as policies, departmentCatalogTable as catalog, departmentConfigsTable as configs } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { PROCEDURE_ROLE_CODES, resolveProcedureFieldDefinitions } from "@workspace/api-zod";
import { resolveConfigDepartmentId } from "./department-config-source.js";

export async function departmentPolicy(departmentId: number) {
  const sourceId = await resolveConfigDepartmentId(departmentId);
  const [policy] = await db.select().from(policies).where(eq(policies.departmentId, sourceId)).orderBy(desc(policies.version)).limit(1);
  return { sourceId, policy };
}

export async function reviewRoles(sourceId: number) {
  const [config] = await db.select().from(configs).where(eq(configs.departmentId, sourceId));
  if (config?.enabledFeatures.dynamicProcedureFields) {
    const role = resolveProcedureFieldDefinitions(config.procedureLogFields, true).find(field => field.id === "competencyLevel");
    return role?.options ?? [];
  }
  if (config?.enabledFeatures.procedureClinicalDetails) return [...PROCEDURE_ROLE_CODES];
  const rows = await db.select({ value: catalog.value }).from(catalog).where(and(eq(catalog.departmentId, sourceId), eq(catalog.kind, "competency_level")));
  return rows.map(row => row.value);
}
