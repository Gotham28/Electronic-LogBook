import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SRC_ROOT = fileURLToPath(new URL("../src/", import.meta.url));
const FRESH_CLASS = /\bfp-[a-z]/;
const FRESH_COMPONENT = /^components\/(?:forms\/FreshFormShell\.tsx$|(?:home|faculty|hod)\/)/;

// Remove these entries as their phone views adopt Fresh Path.
const EXEMPT: { file: string; reason: string; removedBy: string }[] = [
  { file: "components/pages/AssessmentsPage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Assessments phone restyle" },
  { file: "components/pages/AttendancePage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Attendance phone restyle" },
  { file: "components/pages/DataRightsPage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Data rights phone restyle" },
  { file: "components/pages/GrievanceOfficerPage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Grievance officer phone restyle" },
  { file: "components/pages/NameChangeNotificationPage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Name change notification phone restyle" },
  { file: "components/pages/NotificationsPage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Notifications phone restyle" },
  { file: "components/pages/PrintableLogbook.tsx", reason: "print / desktop-like (out of scope)", removedBy: "Printable logbook phone restyle" },
  { file: "components/pages/PrivacyPolicyPage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Privacy policy phone restyle" },
  { file: "components/pages/ProfilePage.tsx", reason: "not yet restyled (pre-Part G)", removedBy: "Profile phone restyle" },
  { file: "components/pages/SummaryPage.tsx", reason: "print / desktop-like (out of scope)", removedBy: "Printable summary phone restyle" },
];

function* nodes(node: ts.Node): Generator<ts.Node> {
  yield node;
  for (const child of node.getChildren()) yield* nodes(child);
}

function parse(file: string, source: string): ts.SourceFile {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function componentFile(specifier: string, importer: string): string | undefined {
  const file = specifier.startsWith("@/")
    ? specifier.slice(2)
    : specifier.startsWith(".")
      ? path.posix.join(path.posix.dirname(importer), specifier)
      : "";
  if (!file.startsWith("components/")) return undefined;
  return file.replace(/\.tsx?$/, "") + ".tsx";
}

function imports(source: ts.SourceFile): Map<string, string> {
  const result = new Map<string, string>();
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const file = componentFile(statement.moduleSpecifier.text, source.fileName);
      const clause = statement.importClause;
      if (!file || !clause || clause.isTypeOnly) continue;
      if (clause.name) result.set(clause.name.text, file);
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const item of clause.namedBindings.elements) {
          if (!item.isTypeOnly) result.set(item.name.text, file);
        }
      }
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const initializer = declaration.initializer;
      if (!ts.isIdentifier(declaration.name) || !initializer || !ts.isCallExpression(initializer)
        || initializer.expression.getText() !== "lazy") continue;
      for (const node of nodes(initializer)) {
        if (!ts.isCallExpression(node) || node.expression.kind !== ts.SyntaxKind.ImportKeyword) continue;
        const specifier = node.arguments[0];
        if (!specifier || !ts.isStringLiteral(specifier)) continue;
        const file = componentFile(specifier.text, source.fileName);
        if (file) result.set(declaration.name.text, file);
      }
    }
  }
  return result;
}

function* renderedComponents(source: ts.SourceFile): Generator<{ name: string; gated: boolean }> {
  for (const node of nodes(source)) {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) continue;
    let gated = false;
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isJsxElement(parent) && parent.openingElement.tagName.getText() === "FeatureGate") {
        gated = true;
        break;
      }
    }
    const name = node.tagName.getText();
    yield { name, gated };
    if (name !== "Route") continue;
    for (const attribute of node.attributes.properties) {
      if (!ts.isJsxAttribute(attribute) || attribute.name.getText() !== "component") continue;
      const value = attribute.initializer;
      if (value && ts.isJsxExpression(value) && value.expression && ts.isIdentifier(value.expression)) {
        yield { name: value.expression.text, gated };
      }
    }
  }
}

function routedFiles(source: ts.SourceFile): string[] {
  const imported = imports(source);
  const routed = new Set<string>();
  for (const { name, gated } of renderedComponents(source)) {
    const file = imported.get(name);
    if (file && (gated || /^components\/pages\/[^/]+\.tsx$/.test(file))) routed.add(file);
  }
  return [...routed].sort();
}

function hasFreshClass(source: ts.SourceFile): boolean {
  for (const node of nodes(source)) {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
      && !ts.isImportDeclaration(node.parent) && FRESH_CLASS.test(node.text)) {
      return true;
    }
  }
  return false;
}

function hasFreshMarker(source: ts.SourceFile, read: (file: string) => ts.SourceFile): boolean {
  if (hasFreshClass(source)) return true;
  const imported = imports(source);
  for (const { name } of renderedComponents(source)) {
    if (name === "FreshFormShell" || name === "FreshFormSection") return true;
    const file = imported.get(name);
    if (file && FRESH_COMPONENT.test(file) && hasFreshClass(read(file))) return true;
  }
  return false;
}

function readSource(file: string): ts.SourceFile {
  return parse(file, fs.readFileSync(path.join(SRC_ROOT, file), "utf8"));
}

test("the detector finds rendered phone routes, including lazy and gated workspaces", () => {
  const source = parse("App.tsx", `
    import { AttendancePage as Attendance } from "@/components/pages/AttendancePage";
    import { UnusedPage } from "@/components/pages/UnusedPage";
    import Settings from "@/components/Settings";
    const Workspace = lazy(() => import("./components/workspaces/Workspace").then(mod => ({ default: mod.Workspace })));
    const routes = <><Route component={Attendance} /><Settings />
      <FeatureGate><Suspense><Workspace /></Suspense></FeatureGate></>;
  `);
  assert.deepEqual(routedFiles(source), [
    "components/pages/AttendancePage.tsx",
    "components/workspaces/Workspace.tsx",
  ]);
});

test("the detector recognizes local and shared Fresh Path markers", () => {
  const readFresh = (file: string) => parse(file, 'const card = <div className="fp-card" />;');
  for (const fixture of [
    '<div className="p-4 fp-card" />',
    '<FreshFormSection />',
    'import { Card as Summary } from "@/components/home/Card"; const view = <Summary />;',
    'import { Card } from "../hod/Card"; const view = <Card />;',
  ]) {
    assert.equal(hasFreshMarker(parse("components/pages/Page.tsx", fixture), readFresh), true, fixture);
  }
  for (const fixture of [
    '// fp-card\nconst page = <div className="p-4" />;',
    'import "../styles/fp-card.css"; const view = <div />;',
    'import { Card } from "@/components/home/Card"; const view = <div />;',
    'import { Card } from "@/components/ui/Card"; const view = <Card />;',
  ]) {
    assert.equal(hasFreshMarker(parse("components/pages/Page.tsx", fixture), readFresh), false, fixture);
  }
  const wrapper = parse("components/pages/Page.tsx", 'import { Card } from "../faculty/Card"; const view = <Card />;');
  assert.equal(hasFreshMarker(wrapper, (file) => parse(file, '<div className="p-4" />')), false);
});

test("every phone route has a Fresh Path marker or a recorded exemption", () => {
  const files = routedFiles(readSource("App.tsx"));
  assert.ok(files.length > 0, "No phone routes discovered in App.tsx");
  const withoutFresh = files.filter((file) => !hasFreshMarker(readSource(file), readSource));
  const uncovered = withoutFresh.filter((file) => !EXEMPT.some((entry) => entry.file === file));
  assert.deepEqual(uncovered, [], "Phone routes missing a Fresh Path marker");
});

test("each Fresh Path exemption still applies to a routed file without a marker", () => {
  const files = new Set(routedFiles(readSource("App.tsx")));
  for (const { file, reason, removedBy } of EXEMPT) {
    assert.ok(files.has(file), `${file} is no longer routed. Remove its exemption (${reason}, ${removedBy}).`);
    assert.equal(hasFreshMarker(readSource(file), readSource), false,
      `${file} now has a Fresh Path marker. Remove its exemption (${reason}, ${removedBy}).`);
  }
});
