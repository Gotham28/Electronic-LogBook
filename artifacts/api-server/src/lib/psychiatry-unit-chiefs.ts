import { and, eq, inArray } from "drizzle-orm";
import { db, psychiatryUnitChiefsTable, usersTable } from "@workspace/db";

export const noUnitChiefMessage = (unit: string) =>
  `No unit chief is set for ${unit}. Ask your HOD to set one.`;

export async function resolveUnitChief(departmentId: number, unit: string): Promise<number | null> {
  const [chief] = await db
    .select({ id: usersTable.id })
    .from(psychiatryUnitChiefsTable)
    .innerJoin(usersTable, eq(psychiatryUnitChiefsTable.userId, usersTable.id))
    .where(and(
      eq(psychiatryUnitChiefsTable.departmentId, departmentId),
      eq(psychiatryUnitChiefsTable.unit, unit),
      eq(usersTable.departmentId, departmentId),
      eq(usersTable.status, "approved"),
      inArray(usersTable.role, ["professor", "hod"]),
    ))
    .limit(1);
  return chief?.id ?? null;
}
