// Case log & conference 1 MB photo uploads (private R2 object, proxied through the API).
// Storage is an in-memory fake; no real credentials exist or are needed.
// AGENTS.md §11: PUT and GET each prove 401 / 403 / 200 / 404 individually, plus §4 ID-collision and §5 feature-gating.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { PGlite } from "@electric-sql/pglite";
import { setup, request, accounts as a, type Account } from "./support.js";
import {
  engine,
  db,
  migrationConnection,
  caseLogsTable,
  conferencesTable,
  departmentConfigsTable,
  studentsTable,
  usersTable,
} from "./database.js";
import { applyMigrations } from "../../../lib/db/src/migrations.js";

// Dummy values only; file-storage.ts fails closed at import, so these must exist before it loads.
process.env.R2_ACCOUNT_ID = "test-account";
process.env.R2_ACCESS_KEY_ID = "test-access-key";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
process.env.R2_BUCKET_NAME = "test-bucket";
const storageModule = await import("../src/lib/file-storage.js");

const objects = new Map<string, { bytes: Buffer; contentType: string }>();
const deleted: string[] = [];
const fake = {
  async put(key: string, bytes: Buffer, contentType: string) {
    objects.set(key, { bytes, contentType });
  },
  async get(key: string) {
    return objects.get(key) ?? null;
  },
  async delete(key: string) {
    deleted.push(key);
    objects.delete(key);
  },
};

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => {
  storageModule.setFileStorageForTests(fake);
  runtime = await setup();
});
after(async () => {
  storageModule.setFileStorageForTests(undefined);
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

const JPEG = (size = 2048) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4, 1)]);
const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
const WEBP = () => Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(32, 3)]);
const PDF = (size = 2048) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(size - 9, 0x20)]);

async function setPhotoFeatures(departmentId: number, features: Record<string, boolean>) {
  const [existing] = await db
    .select()
    .from(departmentConfigsTable)
    .where(eq(departmentConfigsTable.departmentId, departmentId));
  const merged = { ...((existing?.enabledFeatures as Record<string, any>) ?? {}), ...features };
  await db
    .insert(departmentConfigsTable)
    .values({ departmentId, enabledFeatures: merged })
    .onConflictDoUpdate({
      target: departmentConfigsTable.departmentId,
      set: { enabledFeatures: merged },
    });
}

async function newCaseLog(studentId: number, supervisorId: number | null, status: "pending" | "verified" | "rejected" = "pending") {
  const [row] = await db
    .insert(caseLogsTable)
    .values({
      studentId,
      supervisorId,
      date: "2026-01-15",
      patientAge: "30y",
      patientGender: "male",
      diagnosisFinal: "Test Case",
      status,
    })
    .returning();
  return row.id;
}

async function newConferenceLog(studentId: number, supervisorId: number | null, status: "pending" | "verified" | "rejected" = "pending") {
  const [row] = await db
    .insert(conferencesTable)
    .values({
      studentId,
      supervisorId,
      conferenceName: "Annual MicroCon",
      conferenceType: "conference",
      role: "attended",
      date: "2026-01-20",
      status,
    })
    .returning();
  return row.id;
}

async function putFile(path: string, who: Account | undefined, bytes: Buffer, headers: Record<string, string> = {}) {
  const response = await fetch(runtime.base + "/api" + path, {
    method: "PUT",
    body: new Uint8Array(bytes),
    headers: {
      "Content-Type": "application/octet-stream",
      ...(who ? { Authorization: "Bearer " + who.token } : {}),
      ...headers,
    },
  });
  const body = (await response.json().catch(() => null)) as any;
  console.log(`PUT ${path} (${bytes.length} bytes) as ${who ? who.email : "nobody"} -> ${response.status} ${JSON.stringify(body)?.slice(0, 160)}`);
  return { status: response.status, body };
}

async function getFile(path: string, who?: Account) {
  const response = await fetch(runtime.base + "/api" + path, {
    headers: who ? { Authorization: "Bearer " + who.token } : {},
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  let json: any = null;
  if ((response.headers.get("content-type") ?? "").includes("application/json")) {
    json = JSON.parse(bytes.toString());
  }
  console.log(
    `GET ${path} as ${who ? who.email : "nobody"} -> ${response.status} content-type=${response.headers.get("content-type")} nosniff=${response.headers.get("x-content-type-options")} bytes=${bytes.length}${json ? " " + JSON.stringify(json) : ""}`,
  );
  return { status: response.status, headers: response.headers, bytes, body: json };
}

const caseFilePath = (studentId: number, logId: number) => `/students/${studentId}/case-logs/${logId}/file`;
const confFilePath = (studentId: number, logId: number) => `/students/${studentId}/conference-logs/${logId}/file`;

test("migration 0046 enables caseLogPhotos and conferencePhotos for Kannur source Microbiology only", async () => {
  const pg = new PGlite();
  try {
    await applyMigrations(migrationConnection(pg));
    await pg.query(
      `INSERT INTO colleges (id, name, code) VALUES (2, 'Kozhikode Medical College', 'kozhikode-medical-college')`,
    );
    await pg.query(
      `INSERT INTO departments (id, name, code, college_id, is_test, config_source_department_id) VALUES
         (101, 'Microbiology', 'MIC', 1, false, NULL),
         (102, 'Pediatrics', 'PED', 1, false, NULL),
         (103, 'Microbiology', 'TEST-101', 1, true, 101),
         (104, 'Microbiology', 'MIC-KZD', 2, false, NULL)`,
    );
    await pg.query(
      `INSERT INTO department_configs (department_id, enabled_features) VALUES
         (101, '{"postingAttachments": true}'::jsonb),
         (102, '{}'::jsonb),
         (104, '{}'::jsonb)`,
    );
    const { readFile } = await import("node:fs/promises");
    const sql0046 = await readFile(new URL("../../../lib/db/migrations/0046_case_and_conference_photo_uploads.sql", import.meta.url), "utf8");
    const doBlock = sql0046.slice(sql0046.indexOf("DO $$"));
    await pg.exec(doBlock);

    const { rows } = await pg.query(`SELECT department_id, enabled_features FROM department_configs ORDER BY department_id`);
    assert.equal(rows.length, 3);
    assert.equal(rows[0].department_id, 101);
    assert.deepEqual(rows[0].enabled_features, {
      postingAttachments: true,
      caseLogPhotos: true,
      conferencePhotos: true,
    });
    assert.equal(rows[1].department_id, 102);
    assert.deepEqual(rows[1].enabled_features, {});
    assert.equal(rows[2].department_id, 104);
    assert.deepEqual(rows[2].enabled_features, {});
  } finally {
    await pg.close();
  }
});

test("feature gating — PUT returns 403 when disabled, 200 when enabled", async () => {
  const studentId = a.student0.studentId!;
  const caseId = await newCaseLog(studentId, a.faculty0.id);
  const confId = await newConferenceLog(studentId, a.faculty0.id);

  await setPhotoFeatures(a.student0.departmentId!, { caseLogPhotos: false, conferencePhotos: false });
  assert.equal((await putFile(caseFilePath(studentId, caseId), a.student0, JPEG())).status, 403);
  assert.equal((await putFile(confFilePath(studentId, confId), a.student0, JPEG())).status, 403);

  await setPhotoFeatures(a.student0.departmentId!, { caseLogPhotos: true, conferencePhotos: true });
  assert.equal((await putFile(caseFilePath(studentId, caseId), a.student0, JPEG())).status, 200);
  assert.equal((await putFile(confFilePath(studentId, confId), a.student0, JPEG())).status, 200);
});

test("case-logs PUT & GET — §11 four cases (401, 403, 200, 404)", async () => {
  await setPhotoFeatures(a.student0.departmentId!, { caseLogPhotos: true });
  const studentId = a.student0.studentId!;
  const logId = await newCaseLog(studentId, a.faculty0.id);
  const path = caseFilePath(studentId, logId);

  // PUT 401 / 403 / 200 / 404
  assert.equal((await putFile(path, undefined, JPEG())).status, 401, "PUT unauthenticated -> 401");
  for (const who of ["student20", "faculty0", "hod0", "hod1"] as const) {
    assert.equal((await putFile(path, a[who], JPEG())).status, 403, `PUT as ${who} -> 403`);
  }
  const okPut = await putFile(path, a.student0, JPEG(), { "X-File-Name": encodeURIComponent("specimen.jpg") });
  assert.equal(okPut.status, 200, "PUT as owning student -> 200");
  assert.equal(okPut.body.photoFileType, "image/jpeg");
  assert.equal(okPut.body.photoFileName, "specimen.jpg");
  assert.equal("photoFileKey" in okPut.body, false);
  assert.equal((await putFile(caseFilePath(studentId, 999999), a.student0, JPEG())).status, 404, "PUT nonexistent -> 404");

  // GET 401 / 403 / 200 / 404
  assert.equal((await getFile(path)).status, 401, "GET unauthenticated -> 401");
  for (const who of ["student20", "faculty20", "hod1"] as const) {
    assert.equal((await getFile(path, a[who])).status, 403, `GET as ${who} -> 403`);
  }
  // Unassigned professor in same department must also get 403
  const [otherProf] = await db
    .insert(usersTable)
    .values({
      fullName: "Unassigned Prof",
      email: "unassigned-prof-case@example.test",
      role: "professor",
      status: "approved",
      departmentId: a.student0.departmentId,
      passwordHash: "x",
    })
    .returning();
  const otherProfAcct: Account = {
    id: otherProf.id,
    email: otherProf.email,
    role: "professor",
    departmentId: otherProf.departmentId!,
    token: jwt.sign({ id: otherProf.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
  };
  assert.equal((await getFile(path, otherProfAcct)).status, 403, "GET as unassigned same-dept professor -> 403");

  for (const who of ["student0", "faculty0", "hod0"] as const) {
    const okGet = await getFile(path, a[who]);
    assert.equal(okGet.status, 200, `GET as ${who} -> 200`);
    assert.equal(okGet.headers.get("content-type"), "image/jpeg");
    assert.equal(okGet.headers.get("x-content-type-options"), "nosniff");
    assert.equal(okGet.headers.get("cache-control"), "no-store");
  }
  assert.equal((await getFile(caseFilePath(studentId, 999999), a.student0)).status, 404, "GET nonexistent -> 404");

  // Soft-deleted case log returns 404
  const deletedCaseId = await newCaseLog(studentId, a.faculty0.id);
  await putFile(caseFilePath(studentId, deletedCaseId), a.student0, JPEG());
  await db.update(caseLogsTable).set({ deletedAt: new Date() }).where(eq(caseLogsTable.id, deletedCaseId));
  assert.equal((await getFile(caseFilePath(studentId, deletedCaseId), a.student0)).status, 404, "GET soft-deleted -> 404");
});

test("conference-logs PUT & GET — §11 four cases (401, 403, 200, 404)", async () => {
  await setPhotoFeatures(a.student0.departmentId!, { conferencePhotos: true });
  const studentId = a.student0.studentId!;
  const logId = await newConferenceLog(studentId, a.faculty0.id);
  const path = confFilePath(studentId, logId);

  // PUT 401 / 403 / 200 / 404
  assert.equal((await putFile(path, undefined, PNG())).status, 401, "PUT unauthenticated -> 401");
  for (const who of ["student20", "faculty0", "hod0", "hod1"] as const) {
    assert.equal((await putFile(path, a[who], PNG())).status, 403, `PUT as ${who} -> 403`);
  }
  const okPut = await putFile(path, a.student0, PNG(), { "X-File-Name": encodeURIComponent("cme-badge.png") });
  assert.equal(okPut.status, 200, "PUT as owning student -> 200");
  assert.equal(okPut.body.certificateFileType, "image/png");
  assert.equal(okPut.body.certificateFileName, "cme-badge.png");
  assert.equal("certificateFileKey" in okPut.body, false);
  assert.equal((await putFile(confFilePath(studentId, 999999), a.student0, PNG())).status, 404, "PUT nonexistent -> 404");

  // GET 401 / 403 / 200 / 404
  assert.equal((await getFile(path)).status, 401, "GET unauthenticated -> 401");
  for (const who of ["student20", "faculty20", "hod1"] as const) {
    assert.equal((await getFile(path, a[who])).status, 403, `GET as ${who} -> 403`);
  }
  for (const who of ["student0", "faculty0", "hod0"] as const) {
    const okGet = await getFile(path, a[who]);
    assert.equal(okGet.status, 200, `GET as ${who} -> 200`);
    assert.equal(okGet.headers.get("content-type"), "image/png");
  }
  assert.equal((await getFile(confFilePath(studentId, 999999), a.student0)).status, 404, "GET nonexistent -> 404");
});

test("§4 ID-collision — caller whose users.id equals another student's students.id is refused (403)", async () => {
  await setPhotoFeatures(a.student0.departmentId!, { caseLogPhotos: true, conferencePhotos: true });
  const [targetUser] = await db
    .insert(usersTable)
    .values({
      fullName: "Photo Collision Target",
      email: "photo-coll-target@example.test",
      role: "student",
      status: "approved",
      departmentId: a.student0.departmentId,
      passwordHash: "x",
    })
    .returning();
  const [target] = await db
    .insert(studentsTable)
    .values({
      id: 900101,
      userId: targetUser.id,
      batch: "2026",
      registrationNumber: "PCOLL-T",
      kuhsId: "PCOLL-T",
      specialty: "Test",
      dateOfJoining: "2026-01-01",
    })
    .returning();
  const [callerUser] = await db
    .insert(usersTable)
    .values({
      id: 900101,
      fullName: "Photo Collision Caller",
      email: "photo-coll-caller@example.test",
      role: "student",
      status: "approved",
      departmentId: a.student0.departmentId,
      passwordHash: "x",
    })
    .returning();
  await db.insert(studentsTable).values({
    userId: callerUser.id,
    batch: "2026",
    registrationNumber: "PCOLL-C",
    kuhsId: "PCOLL-C",
    specialty: "Test",
    dateOfJoining: "2026-01-01",
  });
  const caller: Account = {
    id: callerUser.id,
    email: callerUser.email,
    role: "student",
    departmentId: callerUser.departmentId!,
    token: jwt.sign({ id: callerUser.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
  };
  assert.equal(caller.id, target.id);

  const caseId = await newCaseLog(target.id, a.faculty0.id);
  const confId = await newConferenceLog(target.id, a.faculty0.id);

  assert.equal((await putFile(caseFilePath(target.id, caseId), caller, JPEG())).status, 403);
  assert.equal((await getFile(caseFilePath(target.id, caseId), caller)).status, 403);
  assert.equal((await putFile(confFilePath(target.id, confId), caller, JPEG())).status, 403);
  assert.equal((await getFile(confFilePath(target.id, confId), caller)).status, 403);
});

test("1 MB limit, image-only magic-byte sniffing, and key replacement", async () => {
  await setPhotoFeatures(a.student0.departmentId!, { caseLogPhotos: true, conferencePhotos: true });
  const studentId = a.student0.studentId!;
  const caseId = await newCaseLog(studentId, a.faculty0.id);
  const path = caseFilePath(studentId, caseId);

  const maxBytes = 1024 * 1024;
  assert.equal((await putFile(path, a.student0, JPEG(maxBytes))).status, 200, "1 MB exact accepted");
  assert.equal((await putFile(path, a.student0, JPEG(maxBytes + 1))).status, 413, "1 MB + 1 byte -> 413");
  assert.equal((await putFile(path, a.student0, PDF(2048), { "Content-Type": "image/jpeg" })).status, 415, "PDF rejected with 415");
  assert.equal((await putFile(path, a.student0, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).status, 415, "SVG rejected with 415");
  assert.equal((await putFile(path, a.student0, Buffer.from("<html><script>alert(1)</script></html>"))).status, 415, "HTML rejected with 415");
  assert.equal((await putFile(path, a.student0, Buffer.alloc(0))).status, 400, "empty body -> 400");

  const webp = await putFile(path, a.student0, WEBP());
  assert.equal(webp.status, 200, "WebP accepted");
  assert.equal(webp.body.photoFileType, "image/webp");
  assert.ok(deleted.length > 0, "replacing a photo deletes the previous R2 object");
});

test("photoFileKey and certificateFileKey never appear in any API response", async () => {
  await setPhotoFeatures(a.student0.departmentId!, { caseLogPhotos: true, conferencePhotos: true });
  const studentId = a.student0.studentId!;

  const createdCase = await request(runtime.base, `/students/${studentId}/case-logs`, a.student0, "POST", {
    supervisorId: String(a.faculty0.id),
    date: "2026-01-15",
    patientAge: "28y",
    patientGender: "female",
    diagnosisFinal: "Culture positive",
  });
  assert.equal(createdCase.status, 201, JSON.stringify(createdCase.body));
  assert.equal("photoFileKey" in createdCase.body, false);

  const createdConf = await request(runtime.base, `/students/${studentId}/conference-logs`, a.student0, "POST", {
    supervisorId: String(a.faculty0.id),
    conferenceName: "MicroCon 2026",
    conferenceType: "conference",
    role: "presented",
    date: "2026-01-16",
  });
  assert.equal(createdConf.status, 201, JSON.stringify(createdConf.body));
  assert.equal("certificateFileKey" in createdConf.body, false);

  const putCase = await putFile(caseFilePath(studentId, createdCase.body.id), a.student0, JPEG());
  assert.equal(putCase.status, 200);
  assert.equal("photoFileKey" in putCase.body, false);

  const putConf = await putFile(confFilePath(studentId, createdConf.body.id), a.student0, PNG());
  assert.equal(putConf.status, 200);
  assert.equal("certificateFileKey" in putConf.body, false);

  const patchedCase = await request(runtime.base, `/students/${studentId}/case-logs/${createdCase.body.id}`, a.student0, "PATCH", {
    diagnosisFinal: "Updated diagnosis",
  });
  assert.equal(patchedCase.status, 200);
  assert.equal("photoFileKey" in patchedCase.body, false);

  const patchedConf = await request(runtime.base, `/students/${studentId}/conference-logs/${createdConf.body.id}`, a.student0, "PATCH", {
    conferenceName: "Updated MicroCon",
  });
  assert.equal(patchedConf.status, 200);
  assert.equal("certificateFileKey" in patchedConf.body, false);

  const logsResp = await request(runtime.base, `/students/${studentId}/logs`, a.student0, "GET");
  assert.equal(logsResp.status, 200, JSON.stringify(logsResp.body));
  for (const row of logsResp.body.caseLogs) assert.equal("photoFileKey" in row, false);
  for (const row of logsResp.body.conferenceLogs) assert.equal("certificateFileKey" in row, false);

  const queueResp = await request(runtime.base, `/professors/${a.faculty0.id}/review-queue`, a.faculty0, "GET");
  assert.equal(queueResp.status, 200);
  for (const row of queueResp.body.pendingReviews) {
    assert.equal("photoFileKey" in row, false);
    assert.equal("certificateFileKey" in row, false);
  }

  const revCase = await request(runtime.base, `/logs/case/${createdCase.body.id}/review`, a.faculty0, "PATCH", {
    status: "verified",
  });
  assert.equal(revCase.status, 200);
  assert.equal("photoFileKey" in revCase.body, false);

  const revConf = await request(runtime.base, `/logs/conference/${createdConf.body.id}/review`, a.faculty0, "PATCH", {
    status: "verified",
  });
  assert.equal(revConf.status, 200);
  assert.equal("certificateFileKey" in revConf.body, false);
});
