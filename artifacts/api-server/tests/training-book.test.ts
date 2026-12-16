import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { accounts, departmentIds, request, setup, type Account } from "./support.js";
import {
  engine,
  db,
  departmentsTable,
  departmentConfigsTable,
  collegesTable,
  getTestCollegeId,
  usersTable,
} from "./database.js";
import { prepareTrainingBook, trainingBookBound } from "../src/lib/training-book.js";
import { bookRegisters, bookInput } from "@workspace/api-zod";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => {
  runtime = await setup();
});
after(async () => {
  runtime?.server.close();
  await engine.close();
});
async function expect(status: number, path: string, account?: Account, data?: unknown, patch = false) {
  const method = patch ? "PATCH" : data ? "POST" : "GET";
  const response = await request(
    runtime.base,
    "/training-book" + path,
    account,
    method,
    data,
    patch ? { "If-Match": "1" } : {},
  );
  const label = Object.keys(accounts).find((key) => accounts[key] === account) ?? "anonymous";
  console.log(method, "/api/training-book" + path, label, "=>", response.status);
  assert.equal(response.status, status, path + " " + label);
  return response.body;
}
test("activation, conflict protection, scope, ordinary and confidential record lifecycle", async () => {
  const { student0: student, student2: outside, faculty0: faculty, faculty20: other, hod0: hod } = accounts;
  const peer = accounts.student20;
  const collegeId = await getTestCollegeId();
  const d = departmentIds[0];
  await expect(403, "/overview", student);
  await assert.rejects(prepareTrainingBook(collegeId, true), /College mismatch/);
  const [college] = await db
    .insert(collegesTable)
    .values({ name: "Kozhikode Medical College", code: "training-test" })
    .returning();
  const untouched = await db.select().from(departmentConfigsTable);
  assert.equal((await prepareTrainingBook(college.id)).action, "create");
  assert.equal(
    (await db.select().from(departmentsTable).where(eq(departmentsTable.collegeId, college.id))).length,
    0,
  );
  const created = await prepareTrainingBook(college.id, true);
  assert.equal((await prepareTrainingBook(college.id, true)).action, "reuse");
  assert.equal(await trainingBookBound(created.departmentId!, created.departmentId!), true);
  assert.equal(await trainingBookBound(created.departmentId!, d), false);
  for (const row of untouched)
    assert.deepEqual(
      (await db.select().from(departmentConfigsTable).where(eq(departmentConfigsTable.id, row.id)))[0],
      row,
    );
  await db.insert(departmentsTable).values({ collegeId: college.id, name: "Paediatrics", code: "PAED" });
  await assert.rejects(prepareTrainingBook(college.id, true), /Ambiguous/);
  // The database also rejects a cross-college mirror before it can reach the catalog.
  await assert.rejects(
    db.update(departmentsTable)
      .set({ isTest: true, configSourceDepartmentId: created.departmentId! })
      .where(eq(departmentsTable.id, d)),
    (error: Error) => String(error.cause).includes("departments_mirror_same_college_fk"),
  );
  await expect(403, "/overview", student);
  const crossCollege = await request(runtime.base, "/departments/" + d + "/catalog", student);
  assert.equal(crossCollege.body.config.enabledFeatures.trainingBook, undefined);
  await db
    .update(departmentsTable)
    .set({ collegeId: college.id, isTest: true, configSourceDepartmentId: created.departmentId! })
    .where(eq(departmentsTable.id, d));
  await db.update(usersTable).set({ collegeId: college.id }).where(eq(usersTable.departmentId, d));
  await db
    .update(departmentConfigsTable)
    .set({ enabledFeatures: { trainingBook: true } })
    .where(eq(departmentConfigsTable.departmentId, departmentIds[2]));
  await expect(403, "/overview", outside);
  await expect(401, "/entries");
  await expect(200, "/overview", student);
  const catalog = await request(runtime.base, "/departments/" + d + "/catalog", student);
  assert.equal(catalog.body.config.enabledFeatures.trainingBook, true);
  const cloned = await request(runtime.base, "/departments/" + departmentIds[2] + "/catalog", outside);
  assert.equal(cloned.body.config.enabledFeatures.trainingBook, undefined);
  const entry = {
    section: "cases",
    date: "2025-01-03",
    values: { diagnosis: "Synthetic", participation: "Presented" },
    reviewerId: faculty.id,
    patientName: "Synthetic resident fixture",
    ipNumber: "DEMO-REF",
  };
  await expect(400, "/entries", student, { ...entry, patientName: undefined });
  await expect(403, "/entries", student, { ...entry, reviewerId: accounts.faculty2.id });
  const { id } = await expect(200, "/entries", student, entry);
  const ref = "/entries/" + id + "/identifiers";
  await expect(401, ref);
  await expect(403, ref, peer);
  await expect(403, ref, other);
  await expect(403, ref, outside);
  assert.equal((await expect(200, ref, student)).ipNumber, entry.ipNumber);
  await expect(200, ref, faculty);
  await expect(404, "/entries/999999/identifiers", student);
  const list = await expect(200, "/entries", student);
  assert.deepEqual(await expect(200, "/entries?counts=1", faculty), [
    { section: "cases", status: "pending", total: 1 },
  ]);
  assert.deepEqual(await expect(200, "/entries?counts=1", other), []);
  assert.deepEqual(await expect(200, "/entries?before=" + id, student), []);
  assert.deepEqual(await expect(200, "/entries?status=verified", student), []);
  assert.deepEqual(
    await expect(200, "/search?section=cases&status=pending", student, { search: "synthetic" }),
    list,
  );
  assert.deepEqual(await expect(200, "/search", student, { search: entry.ipNumber }), []);
  assert.deepEqual(await expect(200, "/search", other, { search: "synthetic" }), []);
  await expect(401, "/search", undefined, { search: "synthetic" });
  await expect(403, "/search", outside, { search: "synthetic" });
  await expect(400, "/entries?section=wrong", student);
  assert.ok(!JSON.stringify(list).includes(entry.ipNumber) && !JSON.stringify(list).includes(entry.patientName));
  assert.deepEqual(await expect(200, "/entries", other), []);
  const review = "/entries/" + id + "/review",
    decision = { verify: true, revision: 1 };
  await expect(401, review, undefined, decision);
  await expect(403, review, other, decision);
  await expect(404, "/entries/999999/review", faculty, decision);
  await expect(200, review, faculty, decision);
  await expect(409, review, faculty, decision);
  await expect(409, "/entries/" + id, student, entry, true);
  const posting = {
    section: "units",
    reviewerId: faculty.id,
    date: "2025-01-01",
    values: { unit: "P1", end: "2025-01-31" },
  };
  const p = (await expect(200, "/entries", student, posting)).id;
  await expect(403, "/entries/" + p, peer, posting, true);
  await expect(404, "/entries/999999", student, posting, true);
  await expect(401, "/entries/" + p, undefined, posting, true);
  await expect(200, "/entries/" + p, student, posting, true);
  const reportPath = "/entries/" + p + "/report";
  const report = { ratings: ["Good", "Poor", "Average", "Good"], remarks: "Private synthetic assessment" };
  await expect(401, reportPath, undefined, report);
  await expect(403, reportPath, other, report);
  await expect(404, "/entries/999999/report", faculty, report);
  await expect(409, reportPath, faculty, report);
  await expect(200, "/entries/" + p + "/review", faculty, { ...decision, revision: 2 });
  await expect(200, reportPath, faculty, report);
  await expect(409, reportPath, faculty, report);
  await expect(401, reportPath);
  for (const actor of [student, other, peer, accounts.hod2]) await expect(403, reportPath, actor);
  await expect(404, "/entries/999999/report", faculty);
  for (const actor of [faculty, hod]) assert.equal((await expect(200, reportPath, actor)).remarks, report.remarks);
  assert.ok(!JSON.stringify(await expect(200, "/entries", student)).includes(report.remarks));
  const reflection = {
    section: "reflection",
    reviewerId: hod.id,
    date: posting.date,
    postingId: p,
    values: { year: "1", kind: "Posting", topic: "A", meaning: "B", next: "C" },
  };
  await expect(403, "/entries", peer, reflection);
  await expect(200, "/entries", student, reflection);
  const image =
    "data:image/jpeg;base64," + Buffer.from([255, 216, 255, ...Array(44).fill(0), 255, 217]).toString("base64");
  const portfolio = {
    section: "portfolio",
    date: entry.date,
    values: { topic: "Example", details: "Test" },
    reviewerId: hod.id,
    photo: image,
  };
  const award = await expect(200, "/entries", student, portfolio);
  const media = "/entries/" + award.id + "/image";
  await expect(401, media);
  await expect(403, media, peer);
  await expect(404, "/entries/999999/image", student);
  assert.equal((await expect(200, media, student)).jpeg, image);
  assert.ok(!JSON.stringify(await expect(200, "/entries", student)).includes(image));
  await expect(400, "/entries", student, { ...portfolio, photo: "data:text/html;base64,AAAA" });
  const marks = {
    section: "marks",
    date: posting.date,
    studentId: student.studentId,
    values: { clinical: "80", theory: "90", period: "First" },
  };
  await expect(403, "/entries", faculty, marks);
  await expect(404, "/entries", hod, { ...marks, studentId: outside.studentId });
  await expect(200, "/entries", hod, marks);
  await expect(200, "/entries/" + award.id + "/review", hod, { verify: false, revision: 1, note: "Revise" });
  await expect(409, "/entries/" + award.id + "/review", hod, decision);
  await expect(409, "/entries/" + award.id, student, portfolio, true);
  const edited = await request(runtime.base, "/training-book/entries/" + award.id, student, "PATCH", portfolio, {
    "If-Match": "2",
  });
  assert.equal(edited.status, 200);
  await expect(200, "/entries/" + award.id + "/review", hod, { verify: true, revision: 3 });
});
test("all 22 registers plus course and portfolio validate, rejecting undeclared fields", () => {
  assert.equal(bookRegisters.length, 24);
  for (const s of bookRegisters) {
    const values = Object.fromEntries(
      s.fields
        .filter((f) => !f.optional)
        .map((f) => [
          f.key,
          f.options?.[0] ??
            (f.type === "date"
              ? "2025-01-02"
              : f.type === "month"
                ? "2025-01"
                : f.type === "number"
                  ? "5"
                  : "Example"),
        ]),
    );
    const payload = {
      section: s.id,
      date: "2025-01-01",
      values,
      postingId: s.id === "reflection" ? 1 : undefined,
      patientName: s.id === "cases" ? "Example" : undefined,
      ipNumber: ["cases", "procedures"].includes(s.id) ? "EX" : undefined,
    };
    assert.ok(bookInput.safeParse(payload).success, s.id);
    assert.ok(!bookInput.safeParse({ ...payload, values: { ...values, patientName: "test" } }).success);
  }
});
