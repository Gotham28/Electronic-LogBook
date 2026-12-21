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
import { setFileStorageForTests, type FileStorage } from "../src/lib/file-storage.js";
import { cleanUpTrainingAttachments, trainingAttachmentKey } from "../src/lib/training-attachment-storage.js";
import { bookRegisters, bookInput, portfolioCategories } from "@workspace/api-zod";

const objects = new Map<string, { bytes: Buffer; contentType: string }>();
const storage: FileStorage = {
  async put(key, bytes, contentType) {
    objects.set(key, { bytes, contentType });
  },
  async get(key) {
    return objects.get(key) ?? null;
  },
  async delete(key) {
    objects.delete(key);
  },
};
const pdfBytes = Buffer.from("%PDF-1.4\n%%EOF\n");
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const webpBytes = Buffer.from("RIFF\x10\x00\x00\x00WEBP", "latin1");
const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
const missingUuid = "00000000-0000-4000-8000-000000000000";

let runtime: Awaited<ReturnType<typeof setup>>;
before(async () => {
  setFileStorageForTests(storage);
  runtime = await setup();
});
after(async () => {
  setFileStorageForTests(undefined);
  runtime?.server.close();
  await engine.close();
});
async function uploadAttachment(
  entryId: number,
  account: Account | undefined,
  bytes: Buffer,
  fileName: string,
  caption?: string,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "X-File-Name": encodeURIComponent(fileName),
  };
  if (caption) headers["X-File-Caption"] = encodeURIComponent(caption);
  if (account) headers.Authorization = `Bearer ${account.token}`;
  const response = await fetch(`${runtime.base}/api/training-book/entries/${entryId}/attachments`, {
    method: "POST",
    body: new Uint8Array(bytes),
    headers,
  });
  const body = await response.json().catch(() => null);
  const label = Object.keys(accounts).find((key) => accounts[key] === account) ?? "anonymous";
  console.log("POST", `/api/training-book/entries/${entryId}/attachments`, label, "=>", response.status);
  return { status: response.status, body };
}
async function downloadAttachment(entryId: number, attachmentId: string, account?: Account) {
  const response = await fetch(`${runtime.base}/api/training-book/entries/${entryId}/attachments/${attachmentId}`, {
    headers: account ? { Authorization: `Bearer ${account.token}` } : {},
  });
  const label = Object.keys(accounts).find((key) => accounts[key] === account) ?? "anonymous";
  console.log("GET", `/api/training-book/entries/${entryId}/attachments/${attachmentId}`, label, "=>", response.status);
  return response;
}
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
    values: { category: "Achievements", topic: "Example", details: "Test" },
    reviewerId: hod.id,
    photo: image,
  };
  await expect(400, "/entries", student, {
    ...portfolio,
    values: { topic: "Missing heading", details: "Test" },
  });
  await expect(400, "/entries", student, {
    ...portfolio,
    values: { category: "Unknown heading", topic: "Bad heading", details: "Test" },
  });
  const award = await expect(200, "/entries", student, portfolio);
  const media = "/entries/" + award.id + "/image";
  await expect(401, media);
  await expect(403, media, peer);
  await expect(404, "/entries/999999/image", student);
  assert.equal((await expect(200, media, student)).jpeg, image);
  assert.ok(!JSON.stringify(await expect(200, "/entries", student)).includes(image));
  await expect(400, "/entries", student, { ...portfolio, photo: "data:text/html;base64,AAAA" });

  // Portfolio multi-file R2 attachments: PDF, JPEG, PNG, WebP + auth matrix (401/403/200/404)
  const attListPath = `/entries/${award.id}/attachments`;
  await expect(401, attListPath);
  await expect(403, attListPath, peer);
  await expect(403, attListPath, other);
  await expect(403, attListPath, outside);
  await expect(404, "/entries/999999/attachments", student);
  assert.deepEqual(await expect(200, attListPath, student), []);
  await expect(200, attListPath, hod);

  assert.equal((await uploadAttachment(award.id, undefined, pdfBytes, "poster.pdf")).status, 401);
  assert.equal((await uploadAttachment(award.id, peer, pdfBytes, "poster.pdf")).status, 403);
  assert.equal((await uploadAttachment(award.id, hod, pdfBytes, "poster.pdf")).status, 403);
  assert.equal((await uploadAttachment(award.id, outside, pdfBytes, "poster.pdf")).status, 403);
  assert.equal((await uploadAttachment(999999, student, pdfBytes, "poster.pdf")).status, 404);
  assert.equal((await uploadAttachment(p, student, pdfBytes, "posting.pdf")).status, 400);
  assert.equal((await uploadAttachment(award.id, student, Buffer.from("not a file"), "bad.txt")).status, 415);
  assert.equal(
    (await uploadAttachment(award.id, student, Buffer.concat([jpegBytes, Buffer.alloc(5 * 1024 * 1024)]), "big.jpg"))
      .status,
    413,
  );

  const upPdf = await uploadAttachment(award.id, student, pdfBytes, "../poster.pdf", "Synthetic poster");
  assert.equal(upPdf.status, 201);
  assert.equal(upPdf.body.contentType, "application/pdf");
  assert.equal(upPdf.body.fileName, "poster.pdf");
  assert.equal(upPdf.body.caption, "Synthetic poster");
  assert.equal((await uploadAttachment(award.id, student, pngBytes, "case.png", "Synthetic PNG")).status, 201);
  assert.equal((await uploadAttachment(award.id, student, webpBytes, "cert.webp")).status, 201);
  const upJpeg = await uploadAttachment(award.id, student, jpegBytes, "stage.jpg");
  assert.equal(upJpeg.status, 201);

  const listedIndex = await expect(200, "/entries", student);
  const indexPortfolio = listedIndex.find((row: any) => row.id === award.id);
  assert.ok(indexPortfolio);
  assert.equal("attachmentCount" in indexPortfolio, false);
  const listedCases = await expect(200, "/entries?section=cases", student);
  assert.equal("attachmentCount" in listedCases[0], false);
  const listedWithFlag = await expect(200, "/entries?includeAttachments=1", student);
  assert.equal(listedWithFlag.find((row: any) => row.id === award.id).attachmentCount, 4);
  const listedWithFiles = await expect(200, "/entries?section=portfolio", student);
  assert.equal(listedWithFiles[0].attachmentCount, 4);

  const pdfDlAnon = await downloadAttachment(award.id, upPdf.body.id);
  assert.equal(pdfDlAnon.status, 401);
  const pdfDlPeer = await downloadAttachment(award.id, upPdf.body.id, peer);
  assert.equal(pdfDlPeer.status, 403);
  const pdfDlOther = await downloadAttachment(award.id, upPdf.body.id, other);
  assert.equal(pdfDlOther.status, 403);
  const pdfDlMiss = await downloadAttachment(award.id, missingUuid, student);
  assert.equal(pdfDlMiss.status, 404);
  const pdfDlOwner = await downloadAttachment(award.id, upPdf.body.id, student);
  assert.equal(pdfDlOwner.status, 200);
  assert.equal(pdfDlOwner.headers.get("x-content-type-options"), "nosniff");
  assert.match(pdfDlOwner.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(Buffer.from(await pdfDlOwner.arrayBuffer()), pdfBytes);
  assert.equal((await downloadAttachment(award.id, upPdf.body.id, hod)).status, 200);

  const deletePath = `${attListPath}/${upJpeg.body.id}`;
  assert.equal((await request(runtime.base, "/training-book" + deletePath, undefined, "DELETE")).status, 401);
  assert.equal((await request(runtime.base, "/training-book" + deletePath, peer, "DELETE")).status, 403);
  assert.equal((await request(runtime.base, "/training-book" + deletePath, hod, "DELETE")).status, 403);
  assert.equal((await request(runtime.base, `/training-book${attListPath}/${missingUuid}`, student, "DELETE")).status, 404);
  assert.equal((await request(runtime.base, "/training-book" + deletePath, student, "DELETE")).status, 200);
  assert.equal(objects.has(trainingAttachmentKey(upJpeg.body.id)), true);
  await cleanUpTrainingAttachments();
  assert.equal(objects.has(trainingAttachmentKey(upJpeg.body.id)), false);

  // Enforce max 10 attachments per entry (3 remain after delete; add 7 more -> 10 ok, 11th -> 409)
  for (let i = 4; i <= 10; i++) {
    assert.equal((await uploadAttachment(award.id, student, pngBytes, `extra-${i}.png`)).status, 201);
  }
  assert.equal((await uploadAttachment(award.id, student, pngBytes, "extra-11.png")).status, 409);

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
  assert.equal((await uploadAttachment(award.id, student, pdfBytes, "locked.pdf")).status, 409);
  assert.equal(
    (await request(runtime.base, `/training-book${attListPath}/${upPdf.body.id}`, student, "DELETE")).status,
    409,
  );
  assert.equal(portfolioCategories.length, 5);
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
