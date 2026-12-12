import { and, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { collegesTable, db, departmentsTable, studentsTable, usersTable } from "@workspace/db";
import { buildCanonicalMirrorEmails, buildMirrorSafeName } from "./department-provisioning.js";

export const testRoles = ["student", "professor", "hod"] as const;
export type TestRole = typeof testRoles[number];

// Only issued by a password login as the provisioned test HOD. The token's
// ordinary id/sessionVersion always identify the currently acting account.
export interface TestLogin {
  hodId: number;
  hodVersion: number;
  mirrorId: number;
  sourceId: number;
  role: TestRole;
}

export async function testRoster(mirrorId: number) {
  const source = alias(departmentsTable, "source");
  const sibling = alias(departmentsTable, "sibling");
  const links = await db.select({ sourceId: source.id, collegeCode: collegesTable.code })
    .from(departmentsTable)
    .innerJoin(source, and(eq(source.id, departmentsTable.configSourceDepartmentId),
      eq(source.collegeId, departmentsTable.collegeId), eq(source.isTest, false)))
    .innerJoin(collegesTable, eq(collegesTable.id, source.collegeId))
    .innerJoin(sibling, and(eq(sibling.configSourceDepartmentId, source.id), eq(sibling.isTest, true)))
    .where(and(eq(departmentsTable.id, mirrorId), eq(departmentsTable.isTest, true))).limit(2);
  if (links.length !== 1) return null;
  const { sourceId, collegeCode } = links[0];
  const emails = buildCanonicalMirrorEmails(buildMirrorSafeName(sourceId, collegeCode));
  const accounts = await db.select({
    id: usersTable.id, role: usersTable.role, email: usersTable.email, status: usersTable.status,
    sessionVersion: usersTable.sessionVersion, studentProfileId: studentsTable.id,
  }).from(usersTable).leftJoin(studentsTable, eq(studentsTable.userId, usersTable.id))
    .where(and(eq(usersTable.departmentId, mirrorId), inArray(usersTable.email, Object.values(emails))));
  function find(role: TestRole) {
    return accounts.find(user => user.email === emails[role] && user.role === role);
  }
  const hod = find("hod");
  if (!hod || hod.status !== "approved") return null;
  const members = { hod, student: find("student"), professor: find("professor") };
  const available = testRoles.filter(role => members[role]?.status === "approved"
    && (role !== "student" || members.student?.studentProfileId != null));
  return { sourceId, members, available };
}

export type TestRoster = NonNullable<Awaited<ReturnType<typeof testRoster>>>;

export async function validateTestLogin(login: TestLogin, user: {
  id: number; role: string; departmentId: number | null; sessionVersion: number;
}) {
  if (!login || login.mirrorId !== user.departmentId || login.role !== user.role ||
      !testRoles.includes(login.role)) return null;
  const roster = await testRoster(login.mirrorId);
  if (!roster || roster.sourceId !== login.sourceId || !roster.available.includes(login.role)) return null;
  const { hod } = roster.members;
  const active = roster.members[login.role];
  return hod.id === login.hodId && hod.sessionVersion === login.hodVersion &&
    active?.id === user.id && active.sessionVersion === user.sessionVersion ? roster : null;
}
