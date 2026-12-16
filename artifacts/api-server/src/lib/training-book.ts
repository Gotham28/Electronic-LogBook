import { db, collegesTable, departmentsTable, departmentConfigsTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";

// Scope is checked once during provisioning. For normal requests use the binding,
// which is never copied with generic department settings.
const template = "kozhikode-paediatrics-v1";
const collegeAliases = [
  "kozhikode medical college",
  "govt. medical college kozhikode",
  "government medical college kozhikode",
  "govt medical college kozhikode",
];
const normal = (value: string) => value.trim().replace(/,/g, "").replace(/\s+/g, " ").toLowerCase();
export async function trainingBookBound(source: number, current: number) {
  const result = await db.execute(sql`SELECT 1 FROM training_book_bindings b
    JOIN departments d ON d.id=b.department_id AND d.college_id=b.college_id
    JOIN departments target ON target.id=${current} AND target.college_id=b.college_id
    WHERE b.department_id=${source} AND b.template=${template}
      AND NOT d.is_test AND d.config_source_department_id IS NULL
      AND (target.id=d.id OR (target.is_test AND target.config_source_department_id=d.id))`);
  return result.rows.length === 1;
}
export async function prepareTrainingBook(collegeId: number, apply = false) {
  if (!Number.isSafeInteger(collegeId) || collegeId < 1) throw new Error("Invalid college ID");
  return db.transaction(async (tx) => {
    // Lock the parent before checking absence. Concurrent department creation also needs the parent.
    const colleges = await tx
      .select({ id: collegesTable.id, name: collegesTable.name })
      .from(collegesTable)
      .where(eq(collegesTable.id, collegeId))
      .for("update");
    const college = colleges[0];
    if (!college || !collegeAliases.includes(normal(college.name))) throw new Error("College mismatch");
    const matches = (
      await tx.select({ id: collegesTable.id, name: collegesTable.name }).from(collegesTable)
    ).filter((c) => collegeAliases.includes(normal(c.name)));
    if (matches.length !== 1) throw new Error("Ambiguous college");
    const all = await tx
      .select()
      .from(departmentsTable)
      .where(eq(departmentsTable.collegeId, collegeId))
      .for("update");
    const candidates = all
      .filter((d) => /pa?ediatr/.test(normal(d.name)) || /^(ped|paed|peds|paeds)$/i.test(d.code))
      .filter((d) => !d.isTest || d.configSourceDepartmentId === null);
    const found = candidates[0];
    if (
      candidates.length > 1 ||
      (found &&
        (found.isTest ||
          found.configSourceDepartmentId !== null ||
          !/^(department of )?pa?ediatrics$/.test(normal(found.name)) ||
          !/^(ped|paed|peds|paeds)$/i.test(found.code)))
    ) {
      throw new Error("Ambiguous or conflicting Paediatrics identity");
    }
    const bound = await tx.execute(
      sql`SELECT department_id,college_id FROM training_book_bindings WHERE template=${template}`,
    );
    if (
      bound.rows.length &&
      (Number(bound.rows[0].department_id) !== found?.id || Number(bound.rows[0].college_id) !== collegeId)
    )
      throw new Error("Existing binding conflict");
    const [config] = found
      ? await tx
          .select()
          .from(departmentConfigsTable)
          .where(eq(departmentConfigsTable.departmentId, found.id))
          .for("update")
      : [];
    if (config?.enabledFeatures.psychiatryWorkspace) throw new Error("Conflicting workspace");
    const action = found ? "reuse" : "create";
    if (!apply) return { action, college: college.name, departmentId: found?.id ?? null, applied: false };
    const dept =
      found ??
      (await tx.insert(departmentsTable).values({ collegeId, name: "Pediatrics", code: "PED" }).returning())[0];
    if (!bound.rows.length)
      await tx.execute(sql`INSERT INTO training_book_bindings(department_id,college_id,template)
        VALUES(${dept.id},${collegeId},${template})`);
    if (config)
      await tx
        .update(departmentConfigsTable)
        .set({ enabledFeatures: { ...config.enabledFeatures, trainingBook: true } })
        .where(and(eq(departmentConfigsTable.id, config.id), eq(departmentConfigsTable.departmentId, dept.id)));
    else
      await tx
        .insert(departmentConfigsTable)
        .values({ departmentId: dept.id, enabledFeatures: { procedureExperience: true, trainingBook: true } });
    return { action, college: college.name, departmentId: dept.id, applied: true };
  });
}
