import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC_ROOT = fileURLToPath(new URL("../src/", import.meta.url));

// Matches a department or dept code access compared against a string literal.
const CODE_LITERAL = /\b(?:department|dept)\w*\??\.code\b[^;\n]{0,40}?[!=]==?\s*["'`]|["'`][^"'`\n]{1,20}["'`]\s*[!=]==?\s*[\w.?]*\b(?:department|dept)\w*\??\.code\b|\b(?:department|dept)Code\b[^;\n]{0,40}?[!=]==?\s*["'`]/i;
// Matches an expression accessing a department or dept name or code.
const NAME_ACCESSOR = /\b(?:department|dept)\w*\??\.(?:name|code)\b|\b(?:department|dept)(?:Name|Code)\b/i;
// Matches a string matching method call or equality/inequality comparison operator.
const MATCH_OPERATOR = /\.(?:test|match|includes|startsWith|endsWith|localeCompare)\(|[!=]==?/;
// Matches specialty or department name keywords used to hardcode behaviour.
const DEPARTMENT_WORD = /psychiatr|pa?ediatr|forensic|physiolog|microbiolog|surg(?:ery|ical)|anatom|patholog|pharmacolog|biochem|dermatolog|ophthalm|orthop|obstetric|gyn(?:a)?ecolog|radiolog|anaesthes|anesthes|community medicine/i;
// Matches a department id access compared against a numeric literal.
const ID_LITERAL = /\b(?:departmentId|department\??\.id|deptId)\b\s*[!=]==?\s*\d+|\b\d+\s*[!=]==?\s*(?:departmentId|department\??\.id|deptId)\b/;

// Add an entry only with the developer's approval; each entry names the task that removes it.
const EXCEPTIONS: { file: string; violatingLines: number; removedBy: string }[] = [];

function collectSourceFiles(rootDir: string): string[] {
  const files: string[] = [];

  function walk(currentDir: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        walk(fullPath);
      } else if (entry.isFile()) {
        if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) continue;
        if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx")) continue;
        files.push(path.relative(rootDir, fullPath).split(path.sep).join("/"));
      }
    }
  }

  walk(rootDir);
  return files.sort();
}

// This check is line-based, so a condition split across lines may be missed.
function findViolations(source: string): { line: number; rule: string; text: string }[] {
  const lines = source.split(/\r?\n/);
  const violations: { line: number; rule: string; text: string }[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const lineText = lines[index];
    const matchedRules: string[] = [];

    if (CODE_LITERAL.test(lineText)) {
      matchedRules.push("code-literal");
    }
    if (NAME_ACCESSOR.test(lineText) && MATCH_OPERATOR.test(lineText) && DEPARTMENT_WORD.test(lineText)) {
      matchedRules.push("name-word");
    }
    if (ID_LITERAL.test(lineText)) {
      matchedRules.push("id-literal");
    }

    if (matchedRules.length > 0) {
      violations.push({
        line: index + 1,
        rule: matchedRules.join(","),
        text: lineText.trim(),
      });
    }
  }

  return violations;
}

test("the detector catches department branching and ignores config flags", () => {
  const positiveFixtures = [
    'if (department.code === "PSY") {',
    'const isPsy = /psychiatry/i.test(department.name);',
    'if (dept.name.includes("Forensic")) return null;',
    'if (departmentId === 1) {',
    'if ("PSY" === data.department.code) {',
    'const ped = departmentName.startsWith("Pediatrics");',
  ];
  for (const line of positiveFixtures) {
    assert.ok(findViolations(line).length >= 1, `Expected violation for: ${line}`);
  }

  const negativeFixtures = [
    'if (features.psychiatryWorkspace === true) {',
    'const title = department.name.toLowerCase().startsWith("department of") ? department.name : "x";',
    'if (role === "student") {',
    'const label = department.name;',
    'if (configuration?.sourceCollege?.code !== "kannur-medical-college") {',
  ];
  for (const line of negativeFixtures) {
    assert.deepEqual(findViolations(line), [], `Expected no violation for: ${line}`);
  }
});

test("no file under src branches on department id, name or code", () => {
  const exceptedFiles = new Set(EXCEPTIONS.map((entry) => entry.file));
  const found: string[] = [];

  for (const file of collectSourceFiles(SRC_ROOT)) {
    if (exceptedFiles.has(file)) continue;
    const source = fs.readFileSync(path.join(SRC_ROOT, file), "utf8");
    for (const violation of findViolations(source)) {
      found.push(`${file}:${violation.line} [${violation.rule}] ${violation.text}`);
    }
  }

  assert.deepEqual(
    found,
    [],
    "Found department id/name/code branching under src. See docs/MOBILE_UI_CONTRACT.md and drive the behaviour from department configuration instead.",
  );
});

test("each exception still matches exactly its recorded count", () => {
  for (const entry of EXCEPTIONS) {
    const source = fs.readFileSync(path.join(SRC_ROOT, entry.file), "utf8");
    const count = findViolations(source).length;

    if (count === 0) {
      assert.fail(`${entry.file} now has 0 violations; task ${entry.removedBy} must delete this entry from EXCEPTIONS.`);
    }
    if (count > entry.violatingLines) {
      assert.fail(`New department branching was added to excepted file ${entry.file} (expected ${entry.violatingLines}, found ${count}).`);
    }
    assert.equal(count, entry.violatingLines, `${entry.file} violation count changed (expected ${entry.violatingLines}, found ${count}).`);
  }
});
