import assert from "node:assert/strict";
import test from "node:test";
import { hodDepartmentSections } from "../src/lib/hod-department-sections.ts";

test("section cards route to the existing catalog editors and summarize loaded data", () => {
  const sections = hodDepartmentSections({
    editors: [
      { id: "procedures", items: [] },
      { id: "postings", items: [{ id: 1 }, { id: 2 }] },
      { id: "academic", items: [] },
      { id: "logbook", items: [] },
      { id: "wording", items: [] },
    ],
    minimumGroups: [{ items: [{ id: 1 }, { id: 2 }] }, { items: [{ id: 3 }] }],
    academicSections: [{ value: "seminar" }],
    logTypeCount: 4,
    residentCount: 1,
  });

  assert.deepEqual(sections.map(({ id }) => id), ["log-types", "minimums", "postings", "members", "academic"]);
  assert.deepEqual(sections.map(({ editorIds }) => editorIds), [
    ["procedures", "wording"], [], ["postings"], [], ["academic", "logbook"],
  ]);
  assert.deepEqual(sections.map(({ status }) => status), [
    "4 configured", "3 targets, 2 groups", "2 configured", "1 resident", "1 section",
  ]);
});

test("hidden postings stay hidden and absent counts stay absent", () => {
  const sections = hodDepartmentSections({
    editors: [{ id: "academic", items: [] }, { id: "logbook", items: [] }, { id: "menu-order", items: [] }],
    minimumGroups: [],
  });

  assert.deepEqual(sections.map(({ id }) => id), ["log-types", "minimums", "members", "academic"]);
  assert.deepEqual(sections.map(({ status }) => status), [undefined, "0 targets, 0 groups", undefined, undefined]);
});

test("empty loaded data can report zero", () => {
  const sections = hodDepartmentSections({
    editors: [{ id: "postings", items: [] }],
    minimumGroups: [],
    academicSections: [],
    logTypeCount: 0,
    residentCount: 0,
  });

  assert.deepEqual(sections.map(({ status }) => status), [
    "0 configured", "0 targets, 0 groups", "0 configured", "0 residents", "0 sections",
  ]);
});
