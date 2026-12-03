import { getActiveDemoProfile } from "./demoDepartments";
import { DEPARTMENT_LABELS, DEPARTMENT_LABEL_KEYS, defaultDepartmentLabel, isDepartmentLabelKey,
  departmentLabelValueSchema } from "../../../../lib/api-zod/src/department-labels";
import { DEPARTMENT_SETTING_TIERS, DEPARTMENT_SETTING_VALUE_TYPES, departmentSettingKeySchema,
  departmentSettingUpdateSchemaFor } from "../../../../lib/api-zod/src/department-settings";
import { logbookSectionSettingsSchema } from "../../../../lib/api-zod/src/logbook-section-settings";
import { logCustomFieldDefinitionsSchema } from "./log-custom-fields";
import { resolveProcedureFieldDefinitions } from "./procedure-log-fields";

export const DEMO_NOT_HANDLED = Symbol("demo-not-handled");
const catalogKeys = { posting: "postings", academic: "academics", case_category: "caseCategories", competency_level: "competencyLevels",
  leave_type: "leaveTypes", conference_level: "conferenceLevels", clinical_work_category: "clinicalWorkCategories", clinical_work_subtype: "clinicalWorkSubtypes" } as const;

function rebuildCatalog(changedKind?: string) {
  const data = getActiveDemoProfile();
  for (const [kind, key] of Object.entries(catalogKeys)) (data.departmentCatalog as unknown as Record<string, unknown>)[key] = data.catalogItems.filter((item) => item.kind === kind);
  if (data.departmentCatalog.config.enabledFeatures.dynamicProcedureFields) {
    const role = data.departmentCatalog.procedureFields?.find((field) => field.id === "competencyLevel");
    data.departmentCatalog.competencyLevels = (role?.options ?? []).map((value, index) => data.catalogItems.find((item) => item.kind === "competency_level" && item.value === value)
      ?? { id: -(index + 1), name: value, value, required: 0, period: "total" as const });
  }
  if (changedKind === "case_category" || changedKind === "academic") {
    const rows = data.catalogItems.filter((item) => item.kind === changedKind && (item.period ?? "total") === "total");
    data.departmentCatalog.config[changedKind === "case_category" ? "requiredCases" : "requiredAcademic"] = rows.length
      ? rows.reduce((sum, row) => sum + row.required, 0) : null;
  }
}

function rebuildLogbook() {
  const data = getActiveDemoProfile();
  const { sections, categories } = data.logbookSections;
  if (!sections.length && !data.departmentCatalog.academicLogbook) return;
  const navigationCategories = categories.map((category) => ({ ...category,
    sectionValues: sections.filter((section) => section.categoryId === category.id).map((section) => section.value) }));
  const genericOptions = data.catalogItems.filter((item) => item.kind === "academic" && !sections.some((section) => section.value === item.value));
  if (navigationCategories[0]) navigationCategories[0].sectionValues.push(...genericOptions.map((item) => item.value));
  data.departmentCatalog.academicLogbook = { ...(data.departmentCatalog.academicLogbook ?? { id: "department", title: "Department logbook" }),
    sections: sections.map(({ categoryId, sortOrder, required, period, revision, ...section }) => section), navigationCategories };
}

const targetCount = (value: unknown) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 100000) throw new Error("Enter a whole-number target between 0 and 100000.");
  return number;
};

/** Only edits the active demo copy. It never calls a real configuration endpoint. */
export function handleDemoSettings(method: string, path: string, body?: any): unknown {
  if (!path.startsWith("/api/admin/department/")) return DEMO_NOT_HANDLED;
  const data = getActiveDemoProfile();
  const catalog = data.departmentCatalog;
  const keyPath = path.slice("/api/admin/department/".length);
  rebuildCatalog();
  if (keyPath === "config/settings" && method === "GET") {
    return Object.entries(DEPARTMENT_SETTING_TIERS).map(([key, tier]) => ({ key, tier,
      valueType: DEPARTMENT_SETTING_VALUE_TYPES[key as keyof typeof DEPARTMENT_SETTING_TIERS], value: catalog.config.enabledFeatures[key] ?? null }));
  }
  if (keyPath.startsWith("config/settings/") && method === "PATCH") {
    const key = departmentSettingKeySchema.parse(decodeURIComponent(keyPath.slice("config/settings/".length)));
    const parsed = departmentSettingUpdateSchemaFor(key).parse(body);
    const before = catalog.config.enabledFeatures[key] ?? null;
    if (JSON.stringify(before) !== JSON.stringify(parsed.expectedValue)) throw new Error("This setting changed. Reload it and try again.");
    (catalog.config.enabledFeatures as Record<string, unknown>)[key] = parsed.value;
    if (key === "dynamicProcedureFields") catalog.procedureFields = resolveProcedureFieldDefinitions(catalog.config.procedureLogFields, Boolean(parsed.value));
    rebuildCatalog();
    return { key, before, after: parsed.value, auditId: null };
  }
  const labelView = (key: typeof DEPARTMENT_LABEL_KEYS[number]) => {
    const definition = DEPARTMENT_LABELS[key];
    const fallback = defaultDepartmentLabel(key, { useThesisAndMandatoryCertificationsLabel: Boolean(catalog.config.enabledFeatures.useThesisAndMandatoryCertificationsLabel) });
    return { key, ...definition, default: fallback, value: catalog.labels?.[key] ?? fallback, override: catalog.labels?.[key] ?? null,
      revision: data.labelRevisions[key] ?? 0 };
  };
  if (keyPath === "labels" && method === "GET") return { labels: DEPARTMENT_LABEL_KEYS.map(labelView), readOnly: false };
  if (keyPath.startsWith("labels/") && ["PATCH", "DELETE"].includes(method)) {
    const key = decodeURIComponent(keyPath.slice("labels/".length));
    if (!isDepartmentLabelKey(key)) throw new Error("Unknown wording key.");
    if (body?.revision !== undefined && body.revision !== (data.labelRevisions[key] ?? 0)) throw new Error("This wording changed. Reload it and try again.");
    catalog.labels ??= {};
    if (method === "DELETE") delete catalog.labels[key];
    else catalog.labels[key] = departmentLabelValueSchema.parse(body?.value);
    data.labelRevisions[key] = (data.labelRevisions[key] ?? 0) + 1;
    return { ...labelView(key), reset: method === "DELETE" };
  }
  if (keyPath === "case-log-fields") {
    if (method === "GET") return { fields: catalog.caseLogFields ?? [], readOnlyConfig: false };
    if (method === "PATCH") {
      catalog.caseLogFields = logCustomFieldDefinitionsSchema.parse(body?.fields);
      return { fields: catalog.caseLogFields, readOnlyConfig: false };
    }
  }
  if (keyPath === "config") {
    if (method === "GET") return catalog.config;
    if (method === "PATCH") {
      if (body?.enabledFeatures) catalog.config.enabledFeatures = { ...catalog.config.enabledFeatures, ...body.enabledFeatures };
      return catalog.config;
    }
  }
  if (keyPath === "procedures" && method === "GET") return catalog.procedures;
  if (keyPath === "catalog" && method === "GET") return data.catalogItems;
  const itemMatch = keyPath.match(/^catalog\/(\d+)(\/usage-count)?$/);
  if (method === "GET" && itemMatch?.[2]) {
    const item = data.catalogItems.find((option) => option.id === Number(itemMatch[1]));
    const field = item?.kind === "case_category" ? "category" : item?.kind === "academic" ? "activityType" : item?.kind === "posting" ? "ward" : "category";
    const rows = data.residents.flatMap((resident) => [...resident.logs.cases, ...resident.logs.procedures, ...resident.logs.academics,
      ...resident.logs.clinicalWorks, ...resident.postings]);
    return { count: item ? rows.filter((row) => row[field] === item.value || row[field] === item.name).length : 0 };
  }
  if (keyPath === "catalog" && method === "POST") {
    if (!(body?.kind in catalogKeys)) throw new Error("Choose a supported department option.");
    const name = String(body.name ?? "").trim();
    const value = String(body.value ?? name).trim();
    if (!name || !value) throw new Error("Enter a name for the option.");
    if (data.catalogItems.some((item) => item.kind === body.kind && item.value === value)) throw new Error("This option already exists.");
    const item = { id: Date.now(), kind: body.kind, name, value, required: targetCount(body.required ?? 0),
      period: body.period === "month" ? "month" as const : "total" as const, parentValue: body.parentValue ?? null };
    data.catalogItems.push(item);
    rebuildCatalog(item.kind); rebuildLogbook();
    return item;
  }
  if (itemMatch && ["PATCH", "DELETE"].includes(method)) {
    const index = data.catalogItems.findIndex((item) => item.id === Number(itemMatch[1]));
    if (index < 0) throw new Error("Department option not found.");
    const item = data.catalogItems[index];
    if (method === "DELETE") data.catalogItems.splice(index, 1);
    else {
      if (body.required !== undefined) item.required = targetCount(body.required);
      if (body.period !== undefined) item.period = body.period === "month" ? "month" : "total";
      if (body.name !== undefined) item.name = String(body.name).trim() || item.name;
    }
    rebuildCatalog(item.kind); rebuildLogbook();
    return method === "DELETE" ? { success: true } : item;
  }
  if (keyPath === "logbook-sections" && method === "GET") return { ...data.logbookSections, readOnly: false };
  if (keyPath.startsWith("logbook-sections") && ["POST", "PATCH"].includes(method)) {
    const create = method === "POST" && keyPath === "logbook-sections";
    const value = create ? `logbook-${crypto.randomUUID()}` : decodeURIComponent(keyPath.slice("logbook-sections/".length));
    const definition = logbookSectionSettingsSchema.parse(create ? body : body?.definition);
    const current = data.logbookSections.sections.find((section) => section.value === value);
    if (!create && (!current || current.revision !== body?.revision)) throw new Error("This section changed. Reload it and try again.");
    if (!data.logbookSections.categories.some((category) => category.id === definition.categoryId)) throw new Error("Choose a logbook navigation group.");
    if (data.logbookSections.sections.some((section) => section.value !== value && section.name.toLowerCase() === definition.name.toLowerCase())) throw new Error("A section with this name already exists.");
    const saved = { ...definition, value, revision: (current?.revision ?? 0) + 1 };
    if (current) Object.assign(current, saved); else data.logbookSections.sections.push(saved);
    data.logbookSections.sections.sort((a, b) => a.sortOrder - b.sortOrder);
    const option = data.catalogItems.find((item) => item.kind === "academic" && item.value === value);
    const changes = { name: definition.name, required: definition.archived ? 0 : definition.required, period: definition.period };
    if (option) Object.assign(option, changes); else data.catalogItems.push({ id: Date.now(), kind: "academic", value, ...changes });
    rebuildCatalog("academic"); rebuildLogbook();
    return { value, revision: saved.revision };
  }
  return DEMO_NOT_HANDLED;
}
