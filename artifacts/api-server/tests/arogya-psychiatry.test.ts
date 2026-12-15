// Mochi in the Psychiatry workspace: page buttons, "my details", progress counts and review counts.
// Synthetic data only. The model is replaced by a local stand-in; no request leaves the process.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { SHORT_CASE_CATEGORY, SHORT_CASE_RECORD_VERSION, psychiatryAssistantRoutes } from "@workspace/api-zod";
import { setup, accounts as a, departmentIds, request } from "./support.js";
import { engine, db, caseLogsTable, departmentConfigsTable, psychiatryEntriesTable } from "./database.js";
import { retrieveWorkflows, roleWorkflows } from "../src/lib/arogya/knowledge/index.js";

const PSYCHIATRY = { psychiatryWorkspace: true, hideTrainingTargets: true };
let runtime: Awaited<ReturnType<typeof setup>>;
const providerCalls: string[] = [];
const prior = { v2: process.env.AROGYA_ASSISTANT_V2_ENABLED, key: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL };
const originalFetch = globalThis.fetch;

before(async () => {
  runtime = await setup();
  await db.update(departmentConfigsTable).set({ enabledFeatures: PSYCHIATRY }).where(eq(departmentConfigsTable.departmentId, departmentIds[0]));
  process.env.AROGYA_ASSISTANT_V2_ENABLED = "true";
  process.env.OPENAI_API_KEY = "synthetic-test-key";
  process.env.OPENAI_MODEL = "synthetic-test-model";
  globalThis.fetch = async (input, init) => {
    if (String(input) === "https://api.openai.com/v1/chat/completions") {
      providerCalls.push(String(init?.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: "Stand-in reply.", steps: [] }) } }] }), { status: 200 });
    }
    return originalFetch(input, init);
  };
});
after(async () => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of [["AROGYA_ASSISTANT_V2_ENABLED", prior.v2], ["OPENAI_API_KEY", prior.key], ["OPENAI_MODEL", prior.model]] as const) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  if (runtime) await new Promise<void>((done) => runtime.server.close(() => done()));
  await engine.close();
});

const ask = (who: keyof typeof a | undefined, question: string, context: Record<string, unknown> = {}) =>
  request(runtime.base, "/arogya/ask", who ? a[who] : undefined, "POST", { question, history: [], context });

test("Psychiatry questions match Psychiatry pages; other departments are unchanged", () => {
  const match = (query: string, features: Record<string, boolean>) => {
    const result = retrieveWorkflows({ query, role: "student", features });
    return result.ambiguous ? "ambiguous" : result.matches[0]?.id ?? "none";
  };
  const cases: Array<[string, string]> = [
    ["Take me to my case logs", "psychiatry-short-cases"],
    ["take me to OPD log", "psychiatry-opd"],
    ["open my ward log", "psychiatry-ward"],
    ["show my journal clubs", "psychiatry-a_jc"],
    ["where do I add a seminar", "psychiatry-a_sem"],
    ["Tell me my details", "psychiatry-profile"],
    ["Tell me my progress", "psychiatry-dashboard"],
    ["how do I print my logbook", "psychiatry-summary"],
    ["show me my assessments", "assessments"],
  ];
  for (const [question, expected] of cases) assert.equal(match(question, PSYCHIATRY), expected, question);
  assert.equal(match("Take me to my case logs", {}), "cases");
  assert.equal(match("how do I print my logbook", {}), "print-logbook");
  assert.equal(match("Tell me my details", {}), "none");
  // Every Psychiatry page Mochi can offer has a matching allowed button in the web app.
  const offered = roleWorkflows("student", PSYCHIATRY).filter((entry) => entry.available && entry.id.startsWith("psychiatry-"));
  assert.ok(offered.length > 20);
  for (const entry of offered) assert.equal(psychiatryAssistantRoutes[entry.id], entry.href, entry.id);
});

test("'Take me to' and 'my details' answer with the page button without the model", async () => {
  const before = providerCalls.length;
  const cases = await ask("student0", "Take me to my case logs");
  assert.equal(cases.status, 200);
  assert.deepEqual(cases.body.actions, [{ id: "psychiatry-short-cases", label: "Short cases", href: "/psychiatry/short-cases" }]);
  const opd = await ask("student0", "take me to OPD log");
  assert.deepEqual(opd.body.actions, [{ id: "psychiatry-opd", label: "OPD log", href: "/psychiatry/opd" }]);
  const details = await ask("student0", "Tell me my details");
  assert.equal(details.status, 200);
  assert.deepEqual(details.body.actions, [{ id: "psychiatry-profile", label: "My profile", href: "/profile" }]);
  assert.equal(providerCalls.length, before, "no model call for a page button");
});

test("other departments keep the standard pages", async () => {
  const response = await ask("student1", "Take me to my case logs");
  assert.equal(response.status, 200);
  assert.ok(response.body.actions.some((action: { href: string }) => action.href === "/cases"));
  assert.ok(!response.body.actions.some((action: { id: string }) => action.id.startsWith("psychiatry-")));
  // Nothing about the Psychiatry pages reaches another department: not its workflow list,
  // its Mochi context, or what is sent to the model.
  for (const role of ["student", "professor", "hod"] as const) {
    assert.ok(!roleWorkflows(role, {}).some((entry) => entry.id.startsWith("psychiatry-")), role);
  }
  const context = await request(runtime.base, "/arogya/context", a.student1);
  assert.equal(context.status, 200);
  assert.ok(!JSON.stringify(context.body).includes("psychiatry-"));
  const before = providerCalls.length;
  const help = await ask("student1", "How do I add a case log?");
  assert.equal(help.status, 200);
  assert.equal(providerCalls.length, before + 1, "the standard department still uses the model for help");
  assert.ok(!providerCalls.at(-1)!.includes("psychiatry-"));
  // In the Psychiatry department the model is offered the Psychiatry pages.
  await ask("student0", "How do I add a long case?");
  assert.ok(providerCalls.at(-1)!.includes("psychiatry-long"));
});

test("progress counts the resident's own Psychiatry entries and short cases, without targets", async () => {
  const own = { departmentId: departmentIds[0], studentId: a.student0.studentId!, values: {} };
  await db.insert(psychiatryEntriesTable).values([
    { ...own, section: "opd", month: "2026-01", status: "verified" },
    { ...own, section: "ward", month: "2026-01", status: "recorded" },
    { ...own, section: "psy-assessment", status: "rejected" },
    { ...own, section: "a_jc", status: "pending" },
    { ...own, section: "thesis", status: "rejected" },
    { ...own, section: "long", status: "draft" },
    { departmentId: departmentIds[0], studentId: a.student20.studentId!, values: {}, section: "opd", month: "2026-01", status: "pending" },
  ]);
  await db.insert(caseLogsTable).values({ studentId: a.student0.studentId!, date: "2026-01-05", patientAge: "30", patientGender: "other", diagnosisFinal: "Synthetic test", category: SHORT_CASE_CATEGORY,
    customFields: { _psychiatryShortCase: SHORT_CASE_RECORD_VERSION }, status: "pending" });

  const response = await ask("student0", "Tell me my progress");
  console.log("EVIDENCE 200 Request:", JSON.stringify({ path: "/api/arogya/ask", auth: "student0", question: "Tell me my progress" }));
  console.log("EVIDENCE 200 Response:", response.status, JSON.stringify({ reply: response.body.reply, facts: response.body.facts }));
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.facts.map((item: { label: string; value: string }) => [item.label, item.value]), [
    ["Clinical", "2 verified; 1 pending verification; 1 returned"],
    ["Academics", "0 verified; 1 pending verification; 0 returned"],
    ["Research & records", "0 verified; 0 pending verification; 1 returned"],
  ]);
  assert.doesNotMatch(response.body.reply, /target/i);
});

test("progress keeps its access checks (401, 403, 404)", async () => {
  const unauthenticated = await ask(undefined, "Tell me my progress");
  console.log("EVIDENCE 401 Response:", unauthenticated.status, JSON.stringify(unauthenticated.body));
  assert.equal(unauthenticated.status, 401);
  const otherResident = await ask("student0", "Tell me my progress", { studentId: a.student20.studentId });
  console.log("EVIDENCE 403 Request:", JSON.stringify({ auth: "student0", studentId: "student20's record" }));
  console.log("EVIDENCE 403 Response:", otherResident.status, JSON.stringify(otherResident.body));
  assert.equal(otherResident.status, 403);
  const missing = await ask("faculty0", "What is this resident's progress?", { studentId: 999999 });
  console.log("EVIDENCE 404 Request:", JSON.stringify({ auth: "faculty0", studentId: 999999 }));
  console.log("EVIDENCE 404 Response:", missing.status, JSON.stringify(missing.body));
  assert.equal(missing.status, 404);
});

test("faculty pending-review counts include Psychiatry entries assigned to them", async () => {
  const own = { departmentId: departmentIds[0], studentId: a.student20.studentId!, values: {}, status: "pending" as const };
  await db.insert(psychiatryEntriesTable).values([
    { ...own, section: "a_cp", reviewerId: a.faculty0.id },
    { ...own, section: "a_ug", reviewerId: a.faculty0.id },
    { ...own, section: "long", reviewerId: a.faculty20.id },
  ]);
  const response = await ask("faculty0", "What is in my review queue?");
  assert.equal(response.status, 200);
  const psychiatry = response.body.facts.find((item: { id: string }) => item.id === "pending-psychiatry");
  assert.equal(psychiatry?.value, 2);
  const other = await ask("faculty1", "What is in my review queue?");
  assert.ok(!other.body.facts.some((item: { id: string }) => item.id === "pending-psychiatry"));
});

test("Psychiatry greetings get a friendly reply with starting points; other departments are unchanged", async () => {
  const before = providerCalls.length;
  for (const greeting of ["hey", "Hi Mochi!", "good morning"]) {
    const response = await ask("student0", greeting);
    assert.equal(response.status, 200, greeting);
    assert.match(response.body.reply, /^Hi! /, greeting);
    assert.deepEqual(response.body.actions.map((action: { id: string }) => action.id), ["psychiatry-logbook", "psychiatry-dashboard", "psychiatry-summary"]);
  }
  const thanks = await ask("student0", "thanks");
  assert.equal(thanks.body.reply, "You're welcome! Ask me any time.");
  assert.deepEqual(thanks.body.actions, []);
  const unclear = await ask("student0", "qwerty zxcvb");
  assert.match(unclear.body.reply, /^I'm not sure which part of your logbook you mean\. Try "Open my OPD log"/);
  assert.equal(unclear.body.actions.length, 3);
  const faculty = await ask("faculty0", "hey");
  assert.match(faculty.body.reply, /review queue/);
  assert.deepEqual(faculty.body.actions, []);
  assert.equal(providerCalls.length, before, "no model call for greetings");
  // Another department keeps the existing reply.
  const other = await ask("student1", "hey");
  assert.equal(other.status, 200);
  assert.equal(other.body.reply, "I couldn't match that to a supported ELogbook workflow. Which page or task do you mean?");
});
