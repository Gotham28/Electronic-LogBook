import { randomBytes } from "node:crypto";
import { once } from "node:events";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { applyMigrations } from "../../../lib/db/src/migrations.js";
import { engine, migrationConnection, db, collegesTable, departmentsTable, usersTable, studentsTable, departmentConfigsTable, getTestCollegeId,
  procedureTypesTable, departmentCatalogTable } from "./database.js";

process.env.JWT_SECRET = randomBytes(48).toString("hex");
process.env.DRAFT_KEY_SECRET = randomBytes(48).toString("hex");
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.ALLOWED_ORIGINS = "http://localhost:5173";
export const mail = new Map<string, string>();
export const sentEmails: Array<{ to: string; subject: string; text: string; html: string; idempotencyKey?: string }> = [];
export const simulateFailure = { enabled: false };

// Dummy storage settings: src/lib/file-storage.ts fails closed at import when any is missing.
process.env.R2_ACCOUNT_ID = "test-account";
process.env.R2_ACCESS_KEY_ID = "test-access-key";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
process.env.R2_BUCKET_NAME = "test-bucket";

process.env.RESEND_API_KEY = "test-only-resend-key";
process.env.EMAIL_FROM = "noreply@elogbookgothos.test";

// Intercept all outgoing mail to prevent real sends during tests and capture
// verification codes for the test flow to use.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url: string | URL | Request, options?: RequestInit) => {
  if (url === "https://api.resend.com/emails") {
    if (simulateFailure.enabled) {
      return { ok: false, status: 503 } as Response;
    }
    const body = JSON.parse(options?.body as string);
    const requestHeaders = new Headers(options?.headers);
    sentEmails.push({ ...body, ...(requestHeaders.get("Idempotency-Key") ? { idempotencyKey: requestHeaders.get("Idempotency-Key")! } : {}) });
    const match = body.text ? body.text.match(/\b\d{6}\b/) : null;
    mail.set(body.to, match ? match[0] : "SENT");
    return { ok: true, status: 200 } as Response;
  }
  return originalFetch ? originalFetch(url, options) : Promise.reject(new Error("fetch not found"));
};

export const password = "Test-only-pass-492!";
export type Account = { id: number; departmentId: number; role: string; email: string; token: string; studentId?: number };
export const accounts: Record<string, Account> = {};
export const departmentIds: number[] = [];

export async function setup() {
  await applyMigrations(migrationConnection(engine));
  const collegeId = await getTestCollegeId();
  const hash = await bcrypt.hash(password, 10);
  // Synthetic data only. Names are test fixtures, never application defaults.
  for (const [index, name] of ["Pediatrics", "Dermatology", "Cardiology"].entries()) {
    const [department] = await db.insert(departmentsTable).values({ name, code: "TEST-" + index, collegeId }).returning();
    departmentIds.push(department.id);
    await db.insert(departmentConfigsTable).values({ departmentId: department.id, requiredCases: 7 + index,
      requiredProcedures: 11 + index, requiredAcademic: 3 + index });
    await db.insert(procedureTypesTable).values({ departmentId: department.id, name: "Test procedure " + index, group: "Test group " + index, required: 2 + index });
    await db.insert(departmentCatalogTable).values([
      { departmentId: department.id, kind: "posting", name: "Test unit " + index, value: "unit-" + index },
      { departmentId: department.id, kind: "academic", name: "Test discussion " + index, value: "discussion-" + index, required: 3 + index },
      { departmentId: department.id, kind: "competency_level", name: "Observed", value: "observed" },
      { departmentId: department.id, kind: "competency_level", name: "Assisted", value: "assisted" },
      { departmentId: department.id, kind: "competency_level", name: "Performed under supervision", value: "performed_under_supervision" },
      { departmentId: department.id, kind: "competency_level", name: "Performed independently", value: "performed_independently" },
      { departmentId: department.id, kind: "leave_type", name: "Casual Leave", value: "casual", period: "total", required: 9 + index },
      { departmentId: department.id, kind: "leave_type", name: "Academic Leave", value: "academic", period: "total", required: 4 + index },
      { departmentId: department.id, kind: "leave_type", name: "Medical Leave", value: "medical", period: "total", required: 15 },
      { departmentId: department.id, kind: "leave_type", name: "Maternity / Paternity Leave", value: "maternity", period: "total" }
    ]);
    for (const kind of ["hod", "faculty", "faculty2", "student", "student2", "pending"] as const) {
      const role = kind.startsWith("faculty") ? "professor" : kind === "hod" ? "hod" : "student";
      const [user] = await db.insert(usersTable).values({ fullName: name + " Test " + kind, email: kind + index + "@example.test",
        role, status: kind === "pending" ? "pending" : "approved", departmentId: department.id, passwordHash: hash }).returning();
      const record: Account = { id: user.id, email: user.email, role, departmentId: department.id,
        token: jwt.sign({ id: user.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }) };
      if (role === "student") {
        const [student] = await db.insert(studentsTable).values({ userId: user.id, batch: "2026",
          registrationNumber: "TEST-" + user.id, kuhsId: "UNIV-" + user.id, specialty: name, dateOfJoining: "2026-01-01" }).returning();
        record.studentId = student.id;
      }
      accounts[kind + index] = record;
    }
  }
  const { default: app } = await import("../src/app.js");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number };
  return { server, base: "http://127.0.0.1:" + address.port };
}

export async function request(base: string, path: string, account?: Account, method = "GET", body?: unknown, extraHeaders = {}): Promise<{ status: number; body: any; headers: Headers }> {
  let scopedPath = path;
  let scopedBody = body as any;
  if (path.startsWith("/superadmin/") && !path.startsWith("/superadmin/colleges") && !path.startsWith("/superadmin/announcements")) {
    const collegeId = (await db.select({ id: collegesTable.id }).from(collegesTable)
      .where(eq(collegesTable.code, "kannur-medical-college")).limit(1))[0]?.id;
    if (collegeId && !/[?&]collegeId=/.test(scopedPath)) scopedPath += `${scopedPath.includes("?") ? "&" : "?"}collegeId=${collegeId}`;
    if (path === "/superadmin/departments" && method === "POST" && scopedBody?.setup && !scopedBody.setup.collegeId) {
      scopedBody = { ...scopedBody, setup: { ...scopedBody.setup, collegeId } };
    }
    if (path.startsWith("/superadmin/departments/backfill-test-departments")) scopedBody = { ...(scopedBody ?? {}), collegeId };
  }
  const response = await fetch(base + "/api" + scopedPath, {
    method, headers: { ...(account ? { Authorization: "Bearer " + account.token } : {}),
      ...(method !== "GET" ? { "Content-Type": "application/json" } : {}), ...extraHeaders },
    ...(scopedBody === undefined ? {} : { body: JSON.stringify(scopedBody) }),
  });
  return { status: response.status, body: await response.json() as any, headers: response.headers };
}
