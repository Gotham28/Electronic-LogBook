// Off-catalog postings ("Other" with a typed name) follow the department's postingOtherOption
// setting, never a department id or name (AGENTS.md sec 5).
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { setup, request, type Account } from "./support.js";
import { engine, db, departmentsTable, departmentConfigsTable, departmentCatalogTable, usersTable, studentsTable, getTestCollegeId } from "./database.js";

let runtime: Awaited<ReturnType<typeof setup>>;
let fixtureDepartmentId: number;
const fixture: Record<"owner" | "other" | "faculty", Account> = {} as any;
let otherPostingId: number;

before(async () => {
  runtime = await setup();
  const [department] = await db.insert(departmentsTable).values({
    name: "Other posting fixture",
    code: "OTHER-POSTING-FIXTURE",
    collegeId: await getTestCollegeId(),
  }).returning();
  fixtureDepartmentId = department.id;
  await db.insert(departmentConfigsTable).values({ departmentId: department.id, enabledFeatures: {} });
  await db.insert(departmentCatalogTable).values({
    departmentId: department.id,
    kind: "posting",
    name: "Ward A",
    value: "Ward A",
  });
  for (const kind of ["owner", "other", "faculty"] as const) {
    const role = kind === "faculty" ? "professor" : "student";
    const [user] = await db.insert(usersTable).values({
      fullName: "Other posting " + kind,
      email: "other-posting-" + kind + "@example.test",
      role,
      status: "approved",
      departmentId: department.id,
      passwordHash: "unused: this test signs tokens directly",
    }).returning();
    fixture[kind] = {
      id: user.id,
      email: user.email,
      role,
      departmentId: department.id,
      token: jwt.sign({ id: user.id, sessionVersion: 0 }, process.env.JWT_SECRET!, { expiresIn: "1h" }),
    };
    if (role === "student") {
      const [student] = await db.insert(studentsTable).values({
        userId: user.id,
        batch: "2026",
        registrationNumber: "OTHER-POSTING-" + user.id,
        kuhsId: "OTHER-POSTING-UNIV-" + user.id,
        specialty: "Other posting fixture",
        dateOfJoining: "2026-01-01",
      }).returning();
      fixture[kind].studentId = student.id;
    }
  }
});

after(async () => {
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

async function post(label: string, who: Account | undefined, body: unknown) {
  const path = `/students/${fixture.owner.studentId}/postings`;
  const res = await request(runtime.base, path, who, "POST", body);
  console.log(`${label}: POST /api${path} as ${who ? who.email : "nobody"} -> ${res.status} ${JSON.stringify(res.body)}`);
  return res;
}

async function patch(label: string, who: Account | undefined, postingId: number, body: unknown, studentId = fixture.owner.studentId) {
  const path = `/students/${studentId}/postings/${postingId}`;
  const res = await request(runtime.base, path, who, "PATCH", body);
  console.log(`${label}: PATCH /api${path} as ${who ? who.email : "nobody"} -> ${res.status} ${JSON.stringify(res.body)}`);
  return res;
}

test("when postingOtherOption is off, POST rejects off-catalog wards and accepts catalog wards", async () => {
  const offCatalog = await post("setting off, off-catalog ward", fixture.owner, {
    ward: "District programme",
    startDate: "2026-02-01",
    endDate: "2026-02-10",
    supervisorId: fixture.faculty.id,
  });
  assert.equal(offCatalog.status, 400);
  assert.equal(offCatalog.body.message, "Select a posting from your department");

  const catalog = await post("setting off, catalog ward", fixture.owner, {
    ward: "Ward A",
    startDate: "2026-02-01",
    endDate: "2026-02-10",
    supervisorId: fixture.faculty.id,
  });
  assert.equal(catalog.status, 201);
});

test("when postingOtherOption is on, POST accepts an off-catalog ward as pending and still requires a supervisor", async () => {
  await db.update(departmentConfigsTable)
    .set({ enabledFeatures: { postingOtherOption: true } })
    .where(eq(departmentConfigsTable.departmentId, fixtureDepartmentId));

  const created = await post("setting on, off-catalog ward with supervisor", fixture.owner, {
    ward: "District programme",
    startDate: "2026-03-01",
    endDate: "2026-03-10",
    supervisorId: fixture.faculty.id,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.posting.status, "pending");
  assert.equal(created.body.posting.ward, "District programme");
  otherPostingId = created.body.posting.id;

  const offCatalogBody = {
    ward: "District programme",
    startDate: "2026-03-01",
    endDate: "2026-03-10",
    supervisorId: fixture.faculty.id,
  };
  assert.equal((await post("setting on, unauthenticated", undefined, offCatalogBody)).status, 401);
  assert.equal((await post("setting on, wrong owner (another resident, same department)", fixture.other, offCatalogBody)).status, 403);

  const missingSupervisor = await post("setting on, off-catalog ward without supervisor", fixture.owner, {
    ward: "District programme",
    startDate: "2026-03-11",
    endDate: "2026-03-15",
  });
  assert.equal(missingSupervisor.status, 400);
  assert.equal(missingSupervisor.body.message, "Supervisor is required");
});

test("PATCH off-catalog posting: 401 / 403 / 200 / 404", async () => {
  assert.ok(otherPostingId);
  assert.equal((await patch("unauthenticated", undefined, otherPostingId, { ward: "Neuro unit" })).status, 401);
  assert.equal((await patch("wrong owner (another resident, same department)", fixture.other, otherPostingId, { ward: "Neuro unit" })).status, 403);
  const own = await patch("correct owner", fixture.owner, otherPostingId, { ward: "Neuro unit" });
  assert.equal(own.status, 200);
  assert.equal(own.body.ward, "Neuro unit");
  assert.equal((await patch("nonexistent posting", fixture.owner, 999999, { ward: "Neuro unit" })).status, 404);
  assert.equal((await patch("wrong owner on own student path", fixture.other, otherPostingId, { ward: "Neuro unit" }, fixture.other.studentId)).status, 404);
});

test("when postingOtherOption is turned off, PATCH accepts unchanged stored ward and rejects a different off-catalog ward", async () => {
  assert.ok(otherPostingId);
  await db.update(departmentConfigsTable)
    .set({ enabledFeatures: {} })
    .where(eq(departmentConfigsTable.departmentId, fixtureDepartmentId));

  const unchanged = await patch("setting off, unchanged off-catalog ward", fixture.owner, otherPostingId, {
    ward: "Neuro unit",
    endDate: "2026-03-12",
  });
  assert.equal(unchanged.status, 200);
  assert.equal(unchanged.body.ward, "Neuro unit");
  assert.equal(unchanged.body.endDate, "2026-03-12");

  const changed = await patch("setting off, different off-catalog ward", fixture.owner, otherPostingId, {
    ward: "Another unit",
  });
  assert.equal(changed.status, 400);
  assert.equal(changed.body.message, "Select a posting from your department");
});
