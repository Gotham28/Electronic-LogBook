/**
 * Quick re-log: start a new entry from the choices of an earlier one.
 *
 * Privacy (AGENTS.md §8): a value is copied only when it is a configured department choice,
 * a fixed form option, or a current faculty id. Values are built key by key and a stored row
 * is never spread, so patient details and free text cannot travel with them. The queued
 * draft lives in memory only: never in storage, the URL, history state or a log.
 *
 * No React imports, so this can be unit-tested. Nothing here branches on which department
 * is signed in; behaviour comes from configuration.
 */

import type { AcademicLogbookProfile } from "./academic-logbook";
import { categoryPath } from "./academic-navigation";
import type { LogCreateScope } from "./log-create-navigation";

export type RelogType = "case" | "procedure" | "clinical-work" | "academic" | "conference";

/** Form values by the receiving form's own keys. */
export type RelogValues = Partial<Record<
  | "category" | "group" | "procedureName" | "experience" | "subType" | "competency"
  | "type" | "presentationType" | "conferenceType" | "role" | "level" | "supervisorId",
  string
>>;

export interface RelogDraft {
  values: RelogValues;
  /** Display text made only of the copied choices' configured names. */
  detail: string;
}

interface Choice {
  value: string;
  name: string;
  parentValue?: string | null;
}

export interface RelogCatalog {
  config: { enabledFeatures?: Record<string, unknown> | null } | null | undefined;
  caseCategories?: readonly Choice[];
  procedures?: ReadonlyArray<{ group: string; name: string }>;
  procedureFields?: ReadonlyArray<{ id: string; options?: readonly string[] }>;
  competencyLevels?: readonly Choice[];
  clinicalWorkCategories?: readonly Choice[];
  clinicalWorkSubtypes?: readonly Choice[];
  academics?: readonly Choice[];
  academicLogbook?: AcademicLogbookProfile | null;
  conferenceLevels?: readonly Choice[];
  facultyIds: readonly number[];
}

const CONFERENCE_TYPES: readonly Choice[] = [
  { value: "workshop", name: "Workshop" },
  { value: "conference", name: "Conference" },
  { value: "cme", name: "CME" },
];
const CONFERENCE_ROLES: readonly Choice[] = [
  { value: "attended", name: "Attended" },
  { value: "presented", name: "Presented" },
];
const ACADEMIC_PARTICIPATION: readonly string[] = ["Presented", "Attended", "Supervised"];

type StoredRow = Record<string, unknown>;

const choiceFor = (choices: readonly Choice[] | undefined, value: unknown): Choice | undefined =>
  typeof value === "string" && value ? choices?.find((item) => item.value === value) : undefined;

const optionFor = (options: readonly string[] | undefined, value: unknown): string | undefined =>
  typeof value === "string" && value ? options?.find((item) => item === value) : undefined;

function academicChoice(catalog: RelogCatalog, value: unknown): Choice | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const section = catalog.academicLogbook?.sections.find((item) => item.value === value);
  if (section?.archived) return undefined;
  return choiceFor(catalog.academics, value) ?? (section ? { value: section.value, name: section.name || section.value } : undefined);
}

/** The pre-fill for a new entry like `row`, or null when none of its choices may be copied. */
export function buildRelogDraft(type: RelogType, row: StoredRow, catalog: RelogCatalog): RelogDraft | null {
  const values: RelogValues = {};
  const names: string[] = [];
  const take = (key: keyof RelogValues, value: string | undefined, name?: string) => {
    if (!value) return;
    values[key] = value;
    if (name) names.push(name);
  };

  if (type === "case") {
    const category = choiceFor(catalog.caseCategories, row.category);
    take("category", category?.value, category?.name);
  } else if (type === "procedure") {
    const storedGroup = typeof row.procedureGroup === "string" ? row.procedureGroup : "";
    const group = optionFor(catalog.procedures?.map((item) => item.group), storedGroup);
    take("group", group, group);
    // A name is copied only from the configured list, and only under its own group.
    const procedure = (!storedGroup || group)
      ? catalog.procedures?.find((item) => item.name === row.procedureName && (!group || item.group === group))
      : undefined;
    take("procedureName", procedure?.name, procedure?.name);
    const levels = catalog.config?.enabledFeatures?.dynamicProcedureFields
      ? catalog.procedureFields?.find((field) => field.id === "competencyLevel")?.options
      : catalog.competencyLevels?.map((item) => item.value);
    take("experience", optionFor(levels, row.competencyLevel));
  } else if (type === "clinical-work") {
    const category = choiceFor(catalog.clinicalWorkCategories, row.category);
    take("category", category?.value, category?.name);
    const subType = category
      ? choiceFor(catalog.clinicalWorkSubtypes?.filter((item) => item.parentValue === category.value), row.subType)
      : undefined;
    take("subType", subType?.value, subType?.name);
    take("competency", choiceFor(catalog.competencyLevels, row.competency)?.value);
  } else if (type === "academic") {
    const activity = academicChoice(catalog, row.activityType);
    take("type", activity?.value, activity?.name);
    if (activity) {
      const section = catalog.academicLogbook?.sections.find((item) => item.value === activity.value);
      const participation = optionFor(section ? section.participation : ACADEMIC_PARTICIPATION, row.presentationType);
      take("presentationType", participation, participation);
    }
  } else {
    const conferenceType = choiceFor(CONFERENCE_TYPES, row.conferenceType);
    take("conferenceType", conferenceType?.value, conferenceType?.name);
    const role = choiceFor(CONFERENCE_ROLES, row.role);
    take("role", role?.value, role?.name);
    const level = choiceFor(catalog.conferenceLevels, row.level);
    take("level", level?.value, level?.name);
  }

  // A reviewer on their own is not "an entry like this one".
  if (!names.length) return null;
  const supervisor = catalog.facultyIds.find((id) => id === row.supervisorId);
  take("supervisorId", supervisor === undefined ? undefined : String(supervisor));
  return { values, detail: names.join(" · ") };
}

/** The (+) entry that opens the form for this draft, or null when the department does not offer it. */
export function relogTarget<T extends { action: string; href: string }>(
  type: RelogType,
  values: RelogValues,
  options: readonly T[],
  academicLogbook?: AcademicLogbookProfile | null,
): T | null {
  if (type !== "academic") return options.find((option) => option.action === type) ?? null;
  const category = academicLogbook?.navigationCategories?.find((item) => !!values.type && item.sectionValues.includes(values.type));
  const href = category ? categoryPath(category.id) : "/academics";
  return options.find((option) => option.action === "academic" && option.href === href) ?? null;
}

export interface RecentRelogItem<T> extends RelogDraft {
  key: string;
  type: RelogType;
  option: T;
}

export interface RelogLogs {
  caseLogs?: StoredRow[];
  procedureLogs?: StoredRow[];
  clinicalWorkLogs?: StoredRow[];
  academicLogs?: StoredRow[];
  conferenceLogs?: StoredRow[];
}

function loggedAt(row: StoredRow): number {
  const created = Date.parse(String(row.createdAt ?? ""));
  if (!Number.isNaN(created)) return created;
  const dated = Date.parse(String(row.date ?? "").split(" to ")[0]);
  return Number.isNaN(dated) ? 0 : dated;
}

/** The most recently logged distinct entries the resident can log again, newest first. */
export function recentRelogItems<T extends { action: string; href: string }>(
  logs: RelogLogs,
  catalog: RelogCatalog,
  options: readonly T[],
  limit = 3,
): Array<RecentRelogItem<T>> {
  const features = catalog.config?.enabledFeatures ?? {};
  const sources: Array<[RelogType, StoredRow[] | undefined]> = [
    ["case", features.hideCaseLogs || features.psychiatryWorkspace ? [] : logs.caseLogs],
    ["procedure", features.hideProcedureLogs ? [] : logs.procedureLogs],
    ["clinical-work", logs.clinicalWorkLogs],
    ["academic", logs.academicLogs],
    ["conference", logs.conferenceLogs],
  ];
  const rows = sources
    .flatMap(([type, list]) => (list ?? []).map((row) => ({ type, row, at: loggedAt(row) })))
    .sort((a, b) => b.at - a.at || Number(b.row.id) - Number(a.row.id));

  const items: Array<RecentRelogItem<T>> = [];
  const seen = new Set<string>();
  for (const { type, row } of rows) {
    if (items.length >= limit) break;
    const draft = buildRelogDraft(type, row, catalog);
    if (!draft) continue;
    const option = relogTarget(type, draft.values, options, catalog.academicLogbook);
    const same = `${type}|${draft.detail}`;
    if (!option || seen.has(same)) continue;
    seen.add(same);
    items.push({ ...draft, key: `${type}-${String(row.id)}`, type, option });
  }
  return items;
}

const EXPIRY_MS = 60_000;
let queued: { type: RelogType; values: RelogValues; scope: LogCreateScope; at: number } | null = null;

export function queueRelog(type: RelogType, values: RelogValues, scope: LogCreateScope | null, now = Date.now()): void {
  queued = scope ? { type, values: { ...values }, scope: { ...scope }, at: now } : null;
}

/** One-shot: any read empties the queue, and only the same signed-in student and form type get the values. */
export function takeRelog(type: RelogType, scope: LogCreateScope | null, now = Date.now()): RelogValues | null {
  const entry = queued;
  queued = null;
  if (!entry || !scope || entry.type !== type || now - entry.at > EXPIRY_MS) return null;
  const sameScope = (["userId", "studentProfileId", "role", "departmentId", "demoMode"] as const)
    .every((key) => entry.scope[key] === scope[key]);
  return sameScope ? entry.values : null;
}

export function clearRelog(): void {
  queued = null;
}
