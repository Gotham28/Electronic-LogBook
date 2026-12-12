import {CompletionPolicyEditor} from "./CompletionPolicyEditor";
import * as React from "react";
import { toast } from "sonner";
import { apiPost, apiPatch, apiGet, apiDelete } from "@/lib/apiClient";
import { isDemoMode } from "@/lib/session";
import { Trash2, AlertTriangle, ArrowLeft, BookOpen, CalendarDays, ChevronDown, ChevronRight, ClipboardCheck, FolderOpen, Search, Users } from "lucide-react";
import { useDepartment, DEPARTMENT_LABELS, DEPARTMENT_LABEL_GROUPS, defaultDepartmentLabel, type DepartmentLabelKey } from "@/lib/department-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogbookSectionSettings } from "./LogbookSectionSettings";
import { NavOrderSettings } from "./NavOrderSettings";
import { PsychiatrySettings } from "./PsychiatrySettings";
import { TrainingMinimums, type MinimumGroup } from "./hod/TrainingMinimums";
import { CaseLogFieldsCard } from "./CaseLogFieldsCard";
import { Link } from "wouter";
import { hodDepartmentSections, type HodDepartmentSectionId } from "@/lib/hod-department-sections";
import { useIsMobile } from "@/hooks/use-mobile";
import { studentLogTypes } from "@/lib/log-types";
import { navigationForRole } from "@/components/layout/AppLayout";
import {
  DepartmentProcedureFieldsCard,
  DynamicProcedureFieldChecklist,
  ProcedureFieldSelector,
  ProcedureFieldRequirementsEditor,
  type DynamicFieldEditorHandle,
} from "./ProcedureFieldRequirements";
import {
  PROCEDURE_LOG_FIELDS,
  getDefaultProcedureFieldDefinitions,
  normalizeProcedureFieldDefinitions,
  procedureFieldDefinitionsSchema,
  type ProcedureFieldDefinition,
} from "@/lib/procedure-log-fields";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const TARGET_KINDS = ["academic", "case_category", "conference_level", "clinical_work_category"];
const COLLAPSE_THRESHOLD = 5;

type WordingItem = {
  key: DepartmentLabelKey; value: string; default: string; override: string | null; revision: number;
  group: string; description: string; maxLength: number;
};
type WordingResponse = { labels: WordingItem[]; readOnly: boolean };
const WORDING_ENDPOINT = "/api/admin/department/labels";

// One label at a time: each row saves and resets on its own, sending the revision it read. A failed
// load or save shows an error; the defaults are never presented as saved values.
function WordingSettings() {
  const department = useDepartment();
  const [wording, setWording] = React.useState<WordingResponse | null>(null);
  const [loadError, setLoadError] = React.useState("");
  // Set when a change was saved on the server but the department context could not reload. It lives here,
  // not in the row, because a saved row remounts (its key includes the revision) and would lose it.
  const [refreshNotice, setRefreshNotice] = React.useState("");
  const generation = React.useRef(0);
  const load = React.useCallback(async () => {
    const request = ++generation.current;
    setLoadError("");
    try {
      const result = await apiGet<WordingResponse>(WORDING_ENDPOINT);
      if (!result || !Array.isArray(result.labels) || typeof result.readOnly !== "boolean"
        || result.labels.some((item) => typeof item?.key !== "string" || typeof item?.revision !== "number")) {
        throw new Error("Could not load department wording");
      }
      if (request === generation.current) setWording(result);
    } catch (error) {
      if (request === generation.current) { setWording(null); setLoadError(error instanceof Error ? error.message : "Could not load department wording"); }
    }
  }, [department.department.id]);
  React.useEffect(() => { void load(); return () => { generation.current++; }; }, [load]);
  const onRowChanged = React.useCallback(async (refreshed: boolean) => {
    setRefreshNotice(refreshed ? "" : "Your change was saved, but the pages could not reload it. Reload this page to see the new wording everywhere.");
    await load();
  }, [load]);

  if (loadError) return <div role="alert" className="space-y-3 rounded-lg border border-status-border bg-status p-4 text-sm text-status-foreground">
    <p>{loadError}</p><Button variant="outline" onClick={() => void load()}>Try again</Button>
  </div>;
  if (!wording) return <p role="status" className="text-sm text-helper">Loading wording…</p>;
  const groups = DEPARTMENT_LABEL_GROUPS.filter((group) => wording.labels.some((item) => item.group === group));
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 border-b border-line-soft pb-4">
        <h3 className="text-lg font-semibold text-ink">Wording</h3>
        <p className="text-sm text-helper">The names residents and faculty see for a few pages and columns. Each one saves on its own, and pages update straight away.</p>
        {wording.readOnly && <p className="text-sm text-status-foreground">This department mirrors another department's settings, so its wording can't be changed here.</p>}
      </div>
      {refreshNotice && <p role="alert" className="rounded-lg border border-status-border bg-status p-3 text-sm text-status-foreground">{refreshNotice}</p>}
      {groups.map((group) => (
        <section key={group} aria-label={`${group} wording`} className="space-y-3">
          <h4 className="text-sm font-semibold uppercase tracking-wide text-helper">{group}</h4>
          {wording.labels.filter((item) => item.group === group).map((item) => (
            <WordingRow key={`${item.key}:${item.revision}`} item={item} readOnly={wording.readOnly} onChanged={onRowChanged} />
          ))}
        </section>
      ))}
    </div>
  );
}

function WordingRow({ item, readOnly, onChanged }: { item: WordingItem; readOnly: boolean; onChanged: (refreshed: boolean) => Promise<void> }) {
  const department = useDepartment();
  const inputId = React.useId();
  // The default shown follows the department's wording flag, the same way the pages resolve it.
  const defaultValue = defaultDepartmentLabel(item.key, {
    useThesisAndMandatoryCertificationsLabel: Boolean(department.config?.enabledFeatures?.useThesisAndMandatoryCertificationsLabel),
  });
  const current = item.override ?? defaultValue;
  const [draft, setDraft] = React.useState(current);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const trimmed = draft.trim();
  const invalid = trimmed.length === 0 || trimmed.length > item.maxLength || /[\r\n]/.test(draft);

  const run = async (operation: () => Promise<unknown>, message: string) => {
    setBusy(true); setError("");
    try {
      await operation();
      // refresh() does not throw; it returns false when the catalog could not reload. The change is already
      // saved on the server, but the pages still show the old wording, so this is not a full success.
      const refreshed = await department.refresh();
      await onChanged(refreshed);
      if (refreshed) toast.success(message);
      else toast.warning(`${message}, but the pages could not reload it. Reload this page to see it everywhere.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save wording");
    } finally { setBusy(false); }
  };
  const save = () => run(() => apiPatch(`${WORDING_ENDPOINT}/${item.key}`, { value: trimmed, revision: item.revision }), "Wording saved");
  const reset = () => run(() => apiDelete(`${WORDING_ENDPOINT}/${item.key}`, { body: JSON.stringify({ revision: item.revision }) }), "Wording reset to default");

  return (
    <div className="space-y-2 rounded-lg border border-line-soft bg-white p-4">
      <Label htmlFor={inputId}>{item.description}</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id={inputId} value={draft} maxLength={item.maxLength} disabled={readOnly || busy}
          aria-invalid={invalid || undefined} aria-describedby={`${inputId}-hint`}
          onChange={(event) => setDraft(event.target.value)} />
        <Button type="button" disabled={readOnly || busy || invalid || trimmed === current} onClick={() => void save()}>Save</Button>
        <Button type="button" variant="outline" disabled={readOnly || busy || item.override === null} onClick={() => void reset()}>Reset to default</Button>
      </div>
      <p id={`${inputId}-hint`} className="text-xs text-helper">
        Default: {defaultValue} · {item.override === null ? "using the default" : "customised"}
      </p>
      {error && <p role="alert" className="text-sm text-status-foreground">{error}</p>}
    </div>
  );
}

function useSearch<T extends { name: string }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  return React.useMemo(() => {
    return q ? items.filter((item) => item.name.toLowerCase().includes(q)) : items;
  }, [items, q]) as T[];
}

function PostingAttachmentSetting() {
  const { config, readOnlyConfig, refresh } = useDepartment();
  const enabled = config?.enabledFeatures?.postingAttachments ?? null;
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState("");

  async function save() {
    setSaving(true);
    setError("");
    try {
      await apiPatch("/api/admin/department/config/settings/postingAttachments", {
        value: enabled !== true,
        expectedValue: enabled,
      });
      if (await refresh()) toast.success(enabled ? "Posting attachments disabled" : "Posting attachments enabled");
      else setError("The setting was saved. Reload this page to see it.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the attachment setting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-b border-slate-200 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">Posting attachments</h4>
          <p className="text-sm text-slate-600">
            {enabled ? "Residents can attach PDF and JPEG files to postings." : "Posting attachments are disabled."}
          </p>
        </div>
        {!readOnlyConfig && (
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : enabled ? "Disable attachments" : "Enable attachments"}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </div>
  );
}

function PostingOtherOptionSetting() {
  const { config, readOnlyConfig, refresh } = useDepartment();
  const enabled = config?.enabledFeatures?.postingOtherOption ?? null;
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState("");

  if (config?.enabledFeatures?.freeTextPostingUnit) return null;

  async function save() {
    setSaving(true);
    setError("");
    try {
      await apiPatch("/api/admin/department/config/settings/postingOtherOption", {
        value: enabled !== true,
        expectedValue: enabled,
      });
      if (await refresh()) toast.success(enabled ? '"Other" posting option disabled' : '"Other" posting option enabled');
      else setError("The setting was saved. Reload this page to see it.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the posting option setting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-b border-slate-200 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">"Other" posting option</h4>
          <p className="text-sm text-slate-600">
            {enabled ? "Residents can choose Other and type a posting name that is not in this list." : "Residents choose only from this list."}
          </p>
        </div>
        {!readOnlyConfig && (
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : enabled ? "Disable Other" : "Enable Other"}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </div>
  );
}

const sectionIcons = {
  "log-types": FolderOpen,
  minimums: ClipboardCheck,
  postings: CalendarDays,
  members: Users,
  academic: BookOpen,
};

const sectionAssets = {
  "log-types": "log-types",
  minimums: "minimums",
  postings: "postings",
  members: "residents",
  academic: "sections",
};

export function HodFeatureIcon({ src, children }: { src: string; children: React.ReactNode }) {
  return (
    <span className="fp-hod-illustration" aria-hidden="true">
      <img src={src} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />
      {children}
    </span>
  );
}

export function DepartmentSettings({ onShowAnalytics, residentCount, analyticsOpen }: {
  onShowAnalytics: () => void;
  residentCount?: number;
  analyticsOpen: boolean;
}) {
  const data = useDepartment();
  const isMobile = useIsMobile();
  const features = data.config?.enabledFeatures ?? {};
  // simplifiedStaffMenus: the HOD never sees the switch that turns the Psychiatry workspace off for the
  // whole department. It stays a Superadmin setting.
  const hasPsychiatrySettings = features.psychiatryWorkspace === true && features.simplifiedStaffMenus !== true;
  // hideTrainingTargets: no completion targets, totals or completion policy on this page.
  const hideTargets = features.hideTrainingTargets === true;
  const procedureTypesEnabled = !features.freeTextProcedures && !features.hideProcedureLogs;
  const [mobileSection, setMobileSection] = React.useState<HodDepartmentSectionId | null>(null);
  const sectionHeadingRef = React.useRef<HTMLHeadingElement>(null);
  const returnSectionRef = React.useRef<HodDepartmentSectionId | null>(null);
  const sectionButtonRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (isMobile && mobileSection) sectionHeadingRef.current?.focus();
  }, [isMobile, mobileSection]);

  const procedureGroupsByName = new Map<string, typeof data.procedures>();
  if (isMobile && procedureTypesEnabled) {
    for (const procedure of data.procedures) {
      const group = procedureGroupsByName.get(procedure.group);
      if (group) group.push(procedure);
      else procedureGroupsByName.set(procedure.group, [procedure]);
    }
  }
  const minimumGroups: MinimumGroup[] = [
    ...Array.from(procedureGroupsByName, ([title, items]) => ({
      id: "procedure:" + title, title, kind: "procedure" as const, items,
    })),
    ...(features.clinicalWorks ? [{ id: "clinical", title: "Clinical work", kind: "catalog" as const, items: data.clinicalWorkCategories }] : []),
    { id: "academic", title: "Academic", kind: "catalog" as const, items: isMobile ? data.academics : data.academics.filter((item) => !data.academicLogbook?.sections.some((section) => section.value === item.value)) },
    ...(!features.hideCaseLogs ? [{ id: "cases", title: "Clinical cases", kind: "catalog" as const, items: data.caseCategories }] : []),
  ].filter((group) => group.items.length > 0);
  
  const sections = React.useMemo(() => {
    const list = [];
    if (procedureTypesEnabled) list.push({ id: "procedures", label: "Procedures", items: data.procedures, kind: "procedure", addLabel: "+ Add procedure", desc: "Procedure groups and types, with the required count for each." });
    if (features.clinicalWorks) list.push({ id: "clinical", label: "Clinical work", items: data.clinicalWorkCategories, kind: "clinical_work_category", addLabel: "+ Add category", desc: "Categories residents log under, the minimum for each (0 means optional), and the sub-types offered. A category with no sub-types is logged without one." });
    if (!features.hidePostings) list.push({ id: "postings", label: data.label("postings.settingsSection"), items: data.postings, kind: "posting", addLabel: "+ Add posting", desc: `${data.label("postings.settingsNoun")}, academic activities and the other lists residents choose from.` });
    list.push({ id: "academic", label: "Academic activities", items: data.academics.filter((item) => !data.academicLogbook?.sections.some((section) => section.value === item.value)), kind: "academic", addLabel: "+ Add activity" });
    list.push({ id: "logbook", label: "Logbook sections", items: (data.academicLogbook?.sections ?? []).map((section, index) => ({ id: index, name: section.name || section.value, required: 0 })), kind: "logbook", addLabel: "+ Add logbook section" });
    if (!features.hideCaseLogs) list.push({ id: "cases", label: "Case categories", items: data.caseCategories ?? [], kind: "case_category", addLabel: "+ Add case category" });
    if (!features.hideProcedureLogs) list.push({ id: "competency", label: "Competency levels", items: data.competencyLevels ?? [], kind: "competency_level", addLabel: "+ Add competency level" });
    if (features.conferenceLevels) list.push({ id: "conference", label: "Conference levels", items: data.conferenceLevels ?? [], kind: "conference_level", addLabel: "+ Add conference level" });
    list.push({ id: "wording", label: "Wording", items: (Object.keys(DEPARTMENT_LABELS) as DepartmentLabelKey[]).map((key, index) => ({ id: index, name: key, required: 0 })), kind: "wording", addLabel: "" });
    list.push({ id: "menu-order", label: "Residents' menu order", items: [], kind: "menu_order", addLabel: "" });
    if (hasPsychiatrySettings) list.push({ id: "psychiatry", label: "Psychiatry workspace", items: [], kind: "psychiatry", addLabel: "" });
    return list;
  }, [procedureTypesEnabled, features, data, hasPsychiatrySettings]);

  const logTypeCount = isMobile && data.config ? studentLogTypes({
    config: data.config,
    navigation: navigationForRole("Student", undefined, false, data.config, isDemoMode(),
      data.academicLogbook, data.department, data.label, data.labels),
    academicLogbook: data.academicLogbook,
    academics: data.academics,
    clinicalWorkCategoriesCount: data.clinicalWorkCategories.length,
    demoMode: isDemoMode(),
  }).length : undefined;
  const mobileSections = hodDepartmentSections({
    editors: sections,
    minimumGroups: hideTargets ? [] : minimumGroups,
    residentCount,
    logTypeCount,
    academicSections: data.academicLogbook?.sections,
  });
  const visibleMobileSections = hideTargets ? mobileSections.filter(({ id }) => id !== "minimums") : mobileSections;
  const selectedMobileSection = isMobile ? visibleMobileSections.find(({ id }) => id === mobileSection) : undefined;
  const editorSections = isMobile ? sections.filter(({ id }) => selectedMobileSection?.editorIds.includes(id)) : sections;

  const [activeSectionId, setActiveSectionId] = React.useState(hideTargets && hasPsychiatrySettings ? "psychiatry" : sections[0].id);
  React.useEffect(() => {
    if (!sections.find(s => s.id === activeSectionId)) {
      setActiveSectionId(sections[0].id);
    }
  }, [sections, activeSectionId]);

  const activeSection = editorSections.find(s => s.id === activeSectionId) || editorSections[0] || sections[0];

  const openMobileSection = (section: (typeof mobileSections)[number]) => {
    returnSectionRef.current = section.id;
    setMobileSection(section.id);
    if (section.editorIds[0]) setActiveSectionId(section.editorIds[0]);
  };

  const closeMobileSection = () => {
    setMobileSection(null);
    requestAnimationFrame(() => sectionButtonRef.current?.focus());
  };

  const clinicalTotal = data.clinicalWorkCategories.filter((item) => item.period === "total").reduce((sum, item) => sum + item.required, 0);
  const totals = [
    ...(!features.hideCaseLogs ? [{ key: "cases", label: "Required clinical cases", value: data.config?.requiredCases }] : []),
    ...(!features.hideProcedureLogs ? [{ key: "procedures", label: "Required procedures", value: data.config?.requiredProcedures }] : []),
    ...(features.clinicalWorks ? [{ key: "clinical", label: "Required clinical work", value: clinicalTotal }] : []),
    { key: "academic", label: "Required academic activities", value: data.config?.requiredAcademic },
  ];

  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const getDraft = (kind: string, id: number | string, current: number) => {
    return drafts[`${kind}:${id}`] ?? String(current);
  };
  const setDraft = (kind: string, id: number | string, value: string) => {
    setDrafts(prev => ({ ...prev, [`${kind}:${id}`]: value }));
  };
  const isDraftDifferent = (kind: string, id: number | string, current: number) => {
    return drafts[`${kind}:${id}`] !== undefined && drafts[`${kind}:${id}`] !== String(current);
  };

  const [procedureGroups, setProcedureGroups] = React.useState<{id: string, name: string, count: number}[]>([]);
  const [groupsError, setGroupsError] = React.useState(false);
  const fetchGroups = React.useCallback(() => {
    setGroupsError(false);
    apiGet<{id: string, name: string, count: number}[]>("/api/admin/department/procedure-groups")
      .then(setProcedureGroups)
      .catch(() => setGroupsError(true));
  }, []);

  React.useEffect(() => {
    fetchGroups();
  }, [fetchGroups, data.department.id]);

  const [deleteTarget, setDeleteTarget] = React.useState<{id: number | string, type: "procedure" | "posting" | "academic" | "case_category" | "competency_level" | "procedure_group" | "conference_level" | "clinical_work_category" | "clinical_work_subtype", name: string, count: number | null} | null>(null);
  const deleteRequestRef = React.useRef(0);
  const lastDeleteTarget = React.useRef<{id: number | string, type: any, name: string, count: number | null} | null>(null);
  React.useEffect(() => {
    if (deleteTarget) lastDeleteTarget.current = deleteTarget;
  }, [deleteTarget]);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  const confirmDelete = async (id: number | string, type: any, name: string) => {
    const requestId = ++deleteRequestRef.current;
    setDeleteTarget({ id, type, name, count: null });
    setDeleteError(null);
    try {
      const endpoint = type === "procedure" ? `/api/admin/department/procedures/${id}/usage-count` 
        : type === "procedure_group" ? `/api/admin/department/procedure-groups/${encodeURIComponent(id as string)}/usage-count` 
        : `/api/admin/department/catalog/${id}/usage-count`;
      const res = await apiGet<{ count: number }>(endpoint);
      if (requestId === deleteRequestRef.current) {
        setDeleteTarget({ id, type, name, count: res.count });
      }
    } catch (err: any) {
      if (requestId === deleteRequestRef.current) {
        setDeleteError(err.message || "Failed to get usage count");
      }
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const endpoint = deleteTarget.type === "procedure" ? `/api/admin/department/procedures/${deleteTarget.id}` 
        : deleteTarget.type === "procedure_group" ? `/api/admin/department/procedure-groups/${encodeURIComponent(deleteTarget.id as string)}` 
        : `/api/admin/department/catalog/${deleteTarget.id}`;
      await apiDelete(endpoint);
      toast.success(`${deleteTarget.name} deleted successfully`);
      try {
        await data.refresh();
      } catch (err: any) {
        toast.warning("Deleted, but the list may be out of date \u2014 refresh the page");
      }
      fetchGroups();
      setDeleteTarget(null);
    } catch (err: any) {
      if (err?.message?.includes("cannot be removed")) {
        setDeleteError(err.message);
      } else {
        setDeleteError(err.message || "Failed to delete");
      }
    } finally {
      setDeleting(false);
    }
  };

  const [busy, setBusy] = React.useState(false);
  async function save(operation: () => Promise<unknown>, message: string) {
    setBusy(true);
    try { await operation(); await data.refresh(); fetchGroups(); toast.success(message); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Could not save settings"); }
    finally { setBusy(false); }
  }

  const patchItem = (id: number | string, kind: string, currentVal: number, period: string | undefined, successMsg: string) => {
    if (!isDraftDifferent(kind, id, currentVal)) return;
    void save(() => apiPatch(`/api/admin/department/${kind === 'procedure' ? 'procedures' : 'catalog'}/${id}`, { 
      required: Number(drafts[`${kind}:${id}`]),
      ...(kind !== 'procedure' ? { period } : {})
    }), successMsg);
  };

  const dynamicProcedureFields = Boolean(features.dynamicProcedureFields);
  const activeDepartmentFields = React.useMemo(
    () => (dynamicProcedureFields ? (data.procedureFields ?? getDefaultProcedureFieldDefinitions()) : []),
    [dynamicProcedureFields, data.procedureFields],
  );
  const departmentFieldsSignature = React.useMemo(
    () => (dynamicProcedureFields ? JSON.stringify(normalizeProcedureFieldDefinitions(activeDepartmentFields)) : ""),
    [dynamicProcedureFields, activeDepartmentFields],
  );
  const defaultEntryLogFields = React.useMemo(
    () => (dynamicProcedureFields
      ? activeDepartmentFields.filter((f) => f.isRequired).map((f) => f.id)
      : (features.procedureClinicalDetails ? [...PROCEDURE_LOG_FIELDS] : [])),
    [dynamicProcedureFields, activeDepartmentFields, features.procedureClinicalDetails],
  );

  const [isAdding, setIsAdding] = React.useState(false);
  const [entryName, setEntryName] = React.useState("");
  const [entryRequired, setEntryRequired] = React.useState("");
  const [entryPeriod, setEntryPeriod] = React.useState("total");
  const [procedureGroup, setProcedureGroup] = React.useState("");
  const [isAddingNewGroup, setIsAddingNewGroup] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [draftProcedureFields, setDraftProcedureFields] = React.useState<ProcedureFieldDefinition[]>(activeDepartmentFields);
  const [entryLogFields, setEntryLogFields] = React.useState<string[]>(defaultEntryLogFields);
  const addFieldEditorRef = React.useRef<DynamicFieldEditorHandle>(null);
  const addProcedureFormRef = React.useRef<HTMLDivElement>(null);
  const shouldScrollToProcedureAdderRef = React.useRef(false);
  const openProcedureAdder = () => {
    shouldScrollToProcedureAdderRef.current = true;
    if (isMobile) setMobileSection("log-types");
    if (activeSectionId !== "procedures") {
      setActiveSectionId("procedures");
    } else {
      setIsAdding(true);
    }
  };

  const resetAddForm = () => {
    setDraftProcedureFields(activeDepartmentFields);
    setEntryLogFields(defaultEntryLogFields);
    setEntryName("");
    setEntryRequired("");
    setEntryPeriod("total");
    setProcedureGroup("");
    setIsAddingNewGroup(false);
    setIsAdding(false);
  };

  React.useEffect(() => {
    setIsAdding(false);
    setEntryName("");
    setEntryRequired("");
    setEntryPeriod("total");
    setProcedureGroup("");
    setIsAddingNewGroup(false);
    setSearchQuery("");
    setDraftProcedureFields(activeDepartmentFields);
    setEntryLogFields(defaultEntryLogFields);
  }, [activeSectionId, features.procedureClinicalDetails, dynamicProcedureFields]);

  React.useEffect(() => {
    if (!isAdding) {
      setDraftProcedureFields(activeDepartmentFields);
      setEntryLogFields(defaultEntryLogFields);
    }
  }, [isAdding, departmentFieldsSignature]);

  React.useEffect(() => {
    if (!shouldScrollToProcedureAdderRef.current) return;
    if (!isAdding) {
      setIsAdding(true);
      return;
    }
    const form = addProcedureFormRef.current;
    if (!form) return;
    form.scrollIntoView({ behavior: isMobile && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    shouldScrollToProcedureAdderRef.current = false;
  }, [isAdding, activeSectionId, isMobile, selectedMobileSection?.id]);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void save(async () => {
      if (activeSection.kind === "procedure") {
        let nextRequiredFields = entryLogFields;
        if (dynamicProcedureFields) {
          const prevFieldIds = new Set(draftProcedureFields.map((f) => f.id));
          const committed = addFieldEditorRef.current ? addFieldEditorRef.current.commitPending() : draftProcedureFields;
          if (!committed) {
            throw new Error("Please fix the highlighted procedure field details before saving.");
          }
          const normalized = normalizeProcedureFieldDefinitions(committed);
          const parsed = procedureFieldDefinitionsSchema.safeParse(normalized);
          if (!parsed.success) {
            throw new Error(parsed.error.issues[0]?.message || "Invalid procedure field configuration");
          }
          const validIds = new Set(normalized.map((f) => f.id));
          const newlyAddedRequired = normalized
            .filter((f) => !prevFieldIds.has(f.id) && f.isRequired)
            .map((f) => f.id);
          nextRequiredFields = [...new Set([...entryLogFields, ...newlyAddedRequired])].filter((id) => validIds.has(id));
          if (JSON.stringify(normalized) !== departmentFieldsSignature) {
            await apiPatch("/api/admin/department/procedure-fields", {
              fields: normalized,
              applyRequiredToExisting: false,
            });
          }
        }
        await apiPost("/api/admin/department/procedures", {
          name: entryName,
          group: procedureGroup,
          required: Number(entryRequired),
          requiredLogFields: nextRequiredFields,
        });
      } else {
        await apiPost("/api/admin/department/catalog", { 
          kind: activeSection.kind, 
          name: entryName, 
          required: TARGET_KINDS.includes(activeSection.kind) ? Number(entryRequired) : 0, 
          period: entryPeriod, 
          value: entryName.trim()
        });
      }
      resetAddForm();
    }, activeSection.kind === "procedure" ? "Procedure type added" : "Log option added");
  };

  const visibleItems = useSearch<{ id: number; name: string; required: number }>(activeSection.items, searchQuery);

  return (
    <div hidden={isMobile && analyticsOpen} className="fp-hod-department space-y-6">
      {isMobile && !selectedMobileSection && (
        <>
          <header>
            <h2 data-tour="hod-requirements" className="fp-greeting">Department</h2>
            <p className="fp-hod-subtitle">{data.department.name}</p>
          </header>
          <ul className="fp-hod-section-list">
            {visibleMobileSections.map((section) => {
              const Icon = sectionIcons[section.id];
              return (
                <li key={section.id}>
                  <button type="button" className={section.id === "minimums" ? "fp-hod-section fp-feature" : "fp-hod-section fp-card"}
                    ref={section.id === returnSectionRef.current ? sectionButtonRef : undefined}
                    onClick={() => openMobileSection(section)}>
                    <HodFeatureIcon src={`${import.meta.env.BASE_URL}fresh/icon-${sectionAssets[section.id]}.png`}><Icon /></HodFeatureIcon>
                    <span>
                      <strong>{section.title}</strong>
                      {section.status && <span className="fp-hod-section-status">{section.status}</span>}
                    </span>
                    <ChevronRight className="fp-hod-chevron" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="fp-btn fp-btn--ghost px-5" onClick={onShowAnalytics}>Department analytics</button>
        </>
      )}

      {selectedMobileSection && (
        <header className="space-y-3">
          <button type="button" className="fp-btn fp-btn--ghost gap-2 px-4" aria-label="Back to Department sections" onClick={closeMobileSection}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Department
          </button>
          <h2 ref={sectionHeadingRef} tabIndex={-1} className="fp-greeting">{selectedMobileSection.title}</h2>
        </header>
      )}

      {selectedMobileSection?.id === "members" && (
        <ul className="fp-hod-section-list">
          {([{ title: "Residents", href: "/mentees" }, { title: "Faculty", href: "/professors" },
            { title: "Pending sign-ups", href: "/student-access" }]).map(({ title, href }) => (
              <li key={href}><Link href={href} className="fp-hod-member-link fp-card">{title}<ChevronRight className="fp-hod-chevron" aria-hidden="true" /></Link></li>
            ))}
        </ul>
      )}

      {!isMobile && (
        <div className="flex flex-col gap-1 border-b border-line-soft pb-4">
          <h2 data-tour="hod-requirements" className="text-2xl font-semibold tracking-tight text-ink">{hideTargets ? "Department settings" : "Training requirements"}</h2>
          <p className="text-sm text-helper">Department of {data.department.name}</p>
        </div>
      )}

      {isMobile && !hideTargets && (
        <div hidden={selectedMobileSection?.id !== "minimums"}>
          <TrainingMinimums groups={minimumGroups} onAddType={openProcedureAdder}
            illustration={<HodFeatureIcon src={`${import.meta.env.BASE_URL}fresh/icon-minimums.png`}><ClipboardCheck /></HodFeatureIcon>}
            status={mobileSections.find(({ id }) => id === "minimums")?.status} />
        </div>
      )}

      {!hideTargets && (!isMobile || selectedMobileSection?.id === "minimums") && (
        <>
          {!isDemoMode() && <CompletionPolicyEditor />}

          <div className="flex flex-wrap gap-3">
            {totals.map(({ key, label, value }) => (
              <div key={key} className="flex flex-col justify-between rounded-xl border border-line-soft bg-white p-4 shadow-sm min-w-[12rem] flex-1">
                <p className="text-xs font-semibold text-soft-ink">{label}</p>
                {value ? (
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-semibold tracking-tight text-ink">{value}</span>
                    <span className="text-[11px] text-helper">Target total</span>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-col gap-0.5">
                    <span className="text-sm font-semibold text-ink">No minimum set yet</span>
                    <span className="text-[11px] leading-4 text-helper"><span className="md:hidden">Residents can still log these. Set a required count under Training minimums and this total will add them up.</span><span className="hidden md:inline">Residents can still log these. Set a required count on any item below and this total will add them up.</span></span>
                  </div>
                )}
              </div>
            ))}
          </div>

        </>
      )}

      {editorSections.length > 0 && <div className={isMobile ? "space-y-4" : "grid gap-6 lg:grid-cols-[15rem_1fr]"}>
        {(!isMobile || editorSections.length > 1) && (
        <div className="space-y-2 lg:sticky lg:top-4 h-fit">
          <div className="lg:hidden">
            <Label htmlFor="section-select" className="sr-only">Section</Label>
            <select 
              id="section-select" 
              className="w-full rounded-xl border border-input bg-white px-3 py-2 text-sm"
              value={isMobile ? activeSection.id : activeSectionId}
              onChange={(e) => setActiveSectionId(e.target.value)}
            >
              {editorSections.map(s => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>
          
          <ul className="hidden lg:flex lg:flex-col gap-1">
            {sections.map(s => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={activeSectionId === s.id ? "page" : undefined}
                  onClick={() => setActiveSectionId(s.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    activeSectionId === s.id 
                      ? "bg-mist text-forest"
                      : "text-soft-ink hover:bg-mist hover:text-ink"
                  }`}
                >
                  <span>{s.label}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${
                    activeSectionId === s.id ? "bg-sage text-forest" : "bg-sage text-soft-ink"
                  }`}>
                    {s.items.length}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        )}

        <div className="fp-hod-editor min-w-0 flex flex-col gap-4 pb-12">
          {activeSection.kind === "logbook" ? <LogbookSectionSettings /> : activeSection.kind === "wording" ? <WordingSettings /> : activeSection.kind === "menu_order" ? <NavOrderSettings /> : activeSection.kind === "psychiatry" ? <PsychiatrySettings /> : <>
          <div className="flex flex-col gap-2 border-b border-slate-200 pb-4">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-lg font-semibold text-ink">{activeSection.label}</h3>
              <Button data-tour="hod-requirements-add" size="sm" onClick={() => setIsAdding(!isAdding)}>
                {activeSection.addLabel}
              </Button>
            </div>
            {activeSection.desc && <p className="text-sm text-helper">{activeSection.desc}</p>}
          </div>

          {activeSection.kind === "posting" && !isDemoMode() && <PostingAttachmentSetting />}
          {activeSection.kind === "posting" && !isDemoMode() && <PostingOtherOptionSetting />}

          {isAdding && (
            <div ref={activeSection.kind === "procedure" ? addProcedureFormRef : undefined} data-tour="hod-requirements-add-form" className="rounded-xl border border-line-soft bg-mist p-4 mb-2">
              <form onSubmit={handleAddSubmit} className="flex flex-wrap items-end gap-4">
                <div className="space-y-2 flex-1 min-w-[200px]">
                  <Label htmlFor="add-name">Name</Label>
                  <Input id="add-name" required maxLength={160} value={entryName} onChange={(e) => setEntryName(e.target.value)} />
                </div>
                
                {activeSection.kind === "procedure" && (
                  <div className="space-y-2 flex-1 min-w-[200px]">
                    <Label htmlFor="add-group">Group</Label>
                    {isAddingNewGroup ? (
                      <Input id="add-group" required maxLength={160} value={procedureGroup} onChange={(e) => setProcedureGroup(e.target.value)} placeholder="Enter new group name" />
                    ) : (
                      <>
                        <Select value={procedureGroup} onValueChange={(v) => { if (v === "NEW_GROUP") { setIsAddingNewGroup(true); setProcedureGroup(""); } else { setProcedureGroup(v); } }}>
                          <SelectTrigger id="add-group"><SelectValue placeholder="Select a group" /></SelectTrigger>
                          <SelectContent>
                            {procedureGroups.map(g => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                            <SelectItem value="NEW_GROUP" className="font-semibold text-forest">+ Add new group</SelectItem>
                          </SelectContent>
                        </Select>
                        {groupsError && (
                          <div className="flex items-center gap-3 mt-1">
                            <p className="text-sm text-status-foreground">Could not load procedure groups.</p>
                            <Button type="button" variant="outline" size="sm" onClick={fetchGroups} disabled={busy}>Retry</Button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {(activeSection.kind === "procedure" || TARGET_KINDS.includes(activeSection.kind)) && (
                  <div className="space-y-2 w-32">
                    <Label htmlFor="add-required">
                      {activeSection.kind === "clinical_work_category" ? "Minimum" : "Required count"}
                    </Label>
                    <Input id="add-required" type="number" min={0} max={100000} required value={entryRequired} onChange={(e) => setEntryRequired(e.target.value)} />
                  </div>
                )}

                {TARGET_KINDS.includes(activeSection.kind) && (
                  <div className="space-y-2 w-32">
                    <Label htmlFor="add-period">Period</Label>
                    <select id="add-period" className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring" value={entryPeriod} onChange={(e) => setEntryPeriod(e.target.value)}>
                      <option value="total">Overall</option>
                      <option value="month">Per month</option>
                    </select>
                  </div>
                )}

                {activeSection.kind === "procedure" && (features.procedureClinicalDetails || dynamicProcedureFields) && <div className="w-full">
                  {dynamicProcedureFields ? (
                    <DynamicProcedureFieldChecklist
                      ref={addFieldEditorRef}
                      mode="procedure"
                      fields={draftProcedureFields}
                      onFieldsChange={setDraftProcedureFields}
                      requiredIds={entryLogFields}
                      onRequiredIdsChange={setEntryLogFields}
                      disabled={busy}
                      readOnlyConfig={data.readOnlyConfig}
                    />
                  ) : (
                    <ProcedureFieldSelector value={entryLogFields} onChange={setEntryLogFields} disabled={busy} />
                  )}
                </div>}
                <div className="flex gap-2 w-full justify-end mt-2">
                  <Button type="button" variant="outline" onClick={resetAddForm}>Cancel</Button>
                  <Button type="submit" disabled={busy}>Add log option</Button>
                </div>
              </form>
            </div>
          )}

          {activeSection.kind === "procedure" && dynamicProcedureFields && (
            <DepartmentProcedureFieldsCard />
          )}

          {activeSection.items.length > COLLAPSE_THRESHOLD && (
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-helper" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${activeSection.label.toLowerCase()}...`}
                aria-label={`Search ${activeSection.label}`}
                className="pl-9"
              />
            </div>
          )}

          {activeSection.kind === "procedure" && (
            <ProceduresList
              query={searchQuery}
              procedureGroups={procedureGroups}
              procedures={activeSection.items}
              getDraft={getDraft}
              setDraft={setDraft}
              isDraftDifferent={isDraftDifferent}
              patchItem={patchItem}
              confirmDelete={confirmDelete}
              busy={busy}
              deleting={deleting}
              groupsError={groupsError}
              fetchGroups={fetchGroups}
            />
          )}

          {activeSection.kind === "case_category" && (
            <div className="mb-4">
              <CaseLogFieldsCard />
            </div>
          )}

          {activeSection.kind === "clinical_work_category" && (
            <div className="flex flex-col space-y-3">
              {activeSection.items.length === 0 && !searchQuery.trim() ? (
                <p className="py-2 text-sm text-helper">No clinical work categories configured.</p>
              ) : visibleItems.length === 0 ? (
                <p className="py-2 text-sm text-helper">No matches for &ldquo;{searchQuery.trim()}&rdquo;.</p>
              ) : (
                <>
                  {searchQuery.trim() && (
                    <p className="text-xs text-helper">Showing {visibleItems.length} of {activeSection.items.length}</p>
                  )}
                  {visibleItems.map(category => (
                    <ClinicalWorkRow
                      key={category.id}
                      category={category as any}
                      subTypes={data.clinicalWorkSubtypes.filter(item => item.parentValue === (category as any).value)}
                      getDraft={getDraft}
                      setDraft={setDraft}
                      isDraftDifferent={isDraftDifferent}
                      patchItem={patchItem}
                      confirmDelete={confirmDelete}
                      busy={busy}
                      deleting={deleting}
                      save={save}
                    />
                  ))}
                </>
              )}
            </div>
          )}

          {!["procedure", "clinical_work_category"].includes(activeSection.kind) && (
            <div className="flex flex-col">
              {visibleItems.length === 0 ? (
                <p className="py-2 text-sm text-helper">
                  {searchQuery.trim() ? `No matches for \u201c${searchQuery.trim()}\u201d.` : 
                    activeSection.kind === "posting" ? "No postings configured." :
                    activeSection.kind === "academic" ? "No academic activities configured." :
                    activeSection.kind === "case_category" ? "No case categories configured." :
                    activeSection.kind === "competency_level" ? "No competency levels configured." :
                    activeSection.kind === "conference_level" ? "No conference levels configured." :
                    "No options configured."
                  }
                </p>
              ) : (
                <>
                  {searchQuery.trim() && (
                    <p className="mb-2 text-xs text-helper">
                      Showing {visibleItems.length} of {activeSection.items.length}
                    </p>
                  )}
                  <div className="flex flex-col divide-y divide-line-soft border-t border-line-soft">
                    {visibleItems.map(item => {
                      const hasCount = ["academic", "case_category", "conference_level"].includes(activeSection.kind);
                      return (
                        <div key={item.id} className="flex items-center justify-between py-3">
                          <div className="flex flex-col">
                            <span className="text-sm font-medium text-ink">{item.name}</span>
                            {TARGET_KINDS.includes(activeSection.kind) && (item as any).period && (
                              <span className="text-xs text-helper">{(item as any).period === "month" ? "per month" : "overall"}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            {hasCount && (
                              <form onSubmit={(e) => {
                                e.preventDefault();
                                patchItem(
                                  item.id, 
                                  activeSection.kind, 
                                  (item as any).required, 
                                  (item as any).period,
                                  activeSection.kind === "academic" ? "Academic target updated" :
                                  activeSection.kind === "case_category" ? "Case target updated" :
                                  "Conference level target updated"
                                );
                              }} className={`flex items-center gap-2 ${activeSection.kind === "conference_level" ? "" : "max-md:hidden"}`}>
                                <Label htmlFor={`target-${item.id}`} className="text-xs text-helper">
                                  Minimum
                                </Label>
                                <Input 
                                  id={`target-${item.id}`}
                                  type="number" 
                                  min={0} 
                                  max={100000}
                                  required 
                                  className="w-20"
                                  aria-label={`Required count for ${item.name}`}
                                  value={getDraft(activeSection.kind, item.id, (item as any).required)}
                                  onChange={(e) => setDraft(activeSection.kind, item.id, e.target.value)}
                                />
                                <Button 
                                  type="submit"
                                  size="sm" 
                                  variant="outline"
                                  disabled={busy || !isDraftDifferent(activeSection.kind, item.id, (item as any).required) || getDraft(activeSection.kind, item.id, (item as any).required).trim() === ""}
                                >
                                  Save
                                </Button>
                              </form>
                            )}
                            <Button 
                              variant="ghost" 
                              size="icon"
                              className="h-8 w-8 text-status-foreground hover:bg-status hover:text-status-foreground"
                              aria-label={`Delete ${item.name}`}
                              disabled={busy || deleting}
                              onClick={() => confirmDelete(item.id, activeSection.kind as any, item.name)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
          </>}
        </div>
      </div>}

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open && !deleting) { ++deleteRequestRef.current; setDeleteTarget(null); setDeleteError(null); } }}>
        <AlertDialogContent className="fp-hod-dialog">
          {(() => {
            const shownTarget = deleteTarget ?? lastDeleteTarget.current;
            return (
              <>
                <AlertDialogHeader>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-status">
                      <AlertTriangle className="h-4 w-4 text-status-foreground" />
                    </div>
                    <div className="flex-1 space-y-3">
                      <AlertDialogTitle className="text-status-foreground">Delete {shownTarget?.name}?</AlertDialogTitle>
                      <AlertDialogDescription asChild>
                        <div>
                          {shownTarget?.count === null ? (
                            deleteError ? (
                              <p className="text-sm text-status-foreground mt-1 leading-relaxed">Checking usage failed.</p>
                            ) : (
                              <p className="text-sm text-status-foreground mt-1 leading-relaxed animate-pulse">Checking usage...</p>
                            )
                          ) : shownTarget && shownTarget.count !== null && shownTarget.count > 0 ? (
                            <p className="text-sm text-status-foreground mt-1 leading-relaxed">
                              {shownTarget.count} student {shownTarget.count === 1 ? 'record currently uses' : 'records currently use'} &apos;{shownTarget.name}&apos;. Deleting it will not affect those existing records, but it will be removed from the dropdown for future entries. Delete anyway?
                            </p>
                          ) : (
                            <p className="text-sm text-status-foreground mt-1 leading-relaxed">
                              No student records currently use this option. Delete?
                            </p>
                          )}
                          {deleteError && shownTarget && shownTarget.count !== null && (
                            <div className="mt-3 p-3 bg-status border border-status-border rounded-md text-sm text-status-foreground font-medium">
                              {deleteError}
                            </div>
                          )}
                        </div>
                      </AlertDialogDescription>
                    </div>
                  </div>
                </AlertDialogHeader>
                <AlertDialogFooter className="mt-4">
                  <Button type="button" variant="outline" disabled={deleting} onClick={() => { ++deleteRequestRef.current; setDeleteTarget(null); setDeleteError(null); }}>
                    Cancel
                  </Button>
                  {shownTarget && shownTarget.count === null && deleteError ? (
                    <Button type="button" onClick={() => { if (deleteTarget) confirmDelete(deleteTarget.id, deleteTarget.type, deleteTarget.name); }} className="bg-destructive hover:bg-deep text-white">
                      Try again
                    </Button>
                  ) : (
                    <Button
                      onClick={handleDelete}
                      disabled={deleting || !deleteTarget || deleteTarget.count === null}
                      className="bg-destructive hover:bg-deep text-white"
                    >
                      {deleting ? "Deleting..." : "Delete"}
                    </Button>
                  )}
                </AlertDialogFooter>
              </>
            );
          })()}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ProceduresList({
  query, procedureGroups, procedures, getDraft, setDraft, isDraftDifferent, patchItem, confirmDelete, busy, deleting, groupsError, fetchGroups
}: any) {
  const groupsMap = new Map();
  procedureGroups.forEach((g: any) => {
    groupsMap.set(g.id, { id: g.id, name: g.name, count: g.count, isOfficial: true, types: [] });
  });

  procedures.forEach((p: any) => {
    let gId = p.group;
    if (!groupsMap.has(gId)) {
      groupsMap.set(gId, { id: gId, name: gId, count: 0, isOfficial: false, types: [] });
    }
    groupsMap.get(gId).types.push(p);
  });

  const allGroups = Array.from(groupsMap.values()).sort((a, b) => a.name.localeCompare(b.name));

  const renderedBlocks: any[] = [];
  let shown = 0;

  allGroups.forEach(g => {
    const matchingTypes = query.trim() 
      ? g.types.filter((t: any) => t.name.toLowerCase().includes(query.trim().toLowerCase()))
      : g.types;
    
    const groupMatches = g.name.toLowerCase().includes(query.trim().toLowerCase());
    if (query.trim() && matchingTypes.length === 0 && !groupMatches) return;
    
    const finalTypes = query.trim() && !groupMatches ? matchingTypes : g.types;
    shown += finalTypes.length;

    renderedBlocks.push(
      <ProcedureGroupBlock 
        key={g.id} 
        group={g} 
        types={finalTypes}
        forceExpand={query.trim().length > 0 && matchingTypes.length > 0}
        {...{ getDraft, setDraft, isDraftDifferent, patchItem, confirmDelete, busy, deleting }}
      />
    );
  });

  return (
    <div className="flex flex-col space-y-3">
      {groupsError && (
        <div className="py-4 flex items-center gap-3">
          <p className="text-sm text-status-foreground">Could not load procedure groups.</p>
          <Button type="button" variant="outline" size="sm" onClick={fetchGroups} disabled={busy}>Retry</Button>
        </div>
      )}
      {allGroups.length === 0 && !query.trim() ? (
        <p className="py-4 text-sm text-helper">No procedure types configured.</p>
      ) : renderedBlocks.length === 0 ? (
        <p className="py-2 text-sm text-helper">No matches for &ldquo;{query.trim()}&rdquo;.</p>
      ) : (
        <>
          {query.trim() && (
            <p className="text-xs text-helper">Showing {shown} of {procedures.length}</p>
          )}
          {renderedBlocks}
        </>
      )}
    </div>
  );
}

function ProcedureGroupBlock({ group, types, forceExpand, getDraft, setDraft, isDraftDifferent, patchItem, confirmDelete, busy, deleting }: any) {
  const [expanded, setExpanded] = React.useState(false);
  const isExpanded = forceExpand || expanded;

  return (
    <div className="flex flex-col border border-line-soft rounded-xl bg-white overflow-hidden">
      <div className="flex items-center justify-between p-3 bg-mist hover:bg-sage transition-colors">
        <button 
          type="button" 
          aria-expanded={isExpanded}
          onClick={() => setExpanded(!expanded)}
          className="flex flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
        >
          <ChevronDown className={`h-4 w-4 shrink-0 text-helper transition-transform ${isExpanded ? "" : "-rotate-90"}`} />
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-ink">{group.name}</span>
            <span className="text-xs text-helper">({group.isOfficial ? group.count : types.length} procedure types)</span>
          </div>
        </button>
        {group.isOfficial && (
          <Button 
            variant="ghost" size="icon" className="h-8 w-8 text-status-foreground hover:bg-status"
            aria-label={`Delete ${group.name}`}
            disabled={busy || deleting}
            onClick={() => confirmDelete(group.id, "procedure_group", group.name)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
      {isExpanded && types.length > 0 && (
        <div className="flex flex-col divide-y divide-line-soft border-t border-line-soft">
          {types.map((p: any) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between p-3 gap-2">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm text-ink font-medium">{p.name}</span>
                <span className="text-xs text-helper">{p.group}</span>
                <ProcedureFieldRequirementsEditor procedure={p} />
              </div>
              <div className="flex items-center gap-3">
                <form onSubmit={(e) => {
                  e.preventDefault();
                  patchItem(p.id, "procedure", p.required, undefined, "Procedure target updated");
                }} className="flex items-center gap-2 max-md:hidden">
                  <Label htmlFor={`target-proc-${p.id}`} className="text-xs text-helper">Minimum</Label>
                  <Input 
                    id={`target-proc-${p.id}`}
                    type="number" min={0} max={100000} required className="w-20"
                    aria-label={`Required count for ${p.name}`}
                    value={getDraft("procedure", p.id, p.required)}
                    onChange={(e) => setDraft("procedure", p.id, e.target.value)}
                  />
                  <Button 
                    type="submit"
                    size="sm" variant="outline"
                    disabled={busy || !isDraftDifferent("procedure", p.id, p.required) || getDraft("procedure", p.id, p.required).trim() === ""}
                  >
                    Save
                  </Button>
                </form>
                <Button 
                  variant="ghost" size="icon" className="h-8 w-8 text-status-foreground hover:bg-status"
                  aria-label={`Delete ${p.name}`}
                  disabled={busy || deleting}
                  onClick={() => confirmDelete(p.id, "procedure", p.name)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ClinicalWorkRow({ 
  category, subTypes, getDraft, setDraft, isDraftDifferent, patchItem, confirmDelete, busy, deleting, save
}: any) {
  const [expanded, setExpanded] = React.useState(false);
  const [newSubTypeName, setNewSubTypeName] = React.useState("");

  const handleAddSubType = (e: React.FormEvent) => {
    e.preventDefault();
    void save(async () => {
      await apiPost("/api/admin/department/catalog", { 
        kind: "clinical_work_subtype", 
        name: newSubTypeName, 
        required: 0, 
        period: "total", 
        value: newSubTypeName.trim(), 
        parentValue: category.value 
      });
      setNewSubTypeName("");
    }, "Log option added");
  };

  return (
    <div className="flex flex-col border border-line-soft rounded-xl bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between p-3 bg-mist gap-2">
        <button 
          type="button" 
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded min-w-[200px]"
        >
          <ChevronDown className={`h-4 w-4 shrink-0 text-helper transition-transform ${expanded ? "" : "-rotate-90"}`} />
          <div className="flex flex-col">
            <span className="text-sm font-medium text-ink">{category.name}</span>
            {category.period === "month" && <span className="text-xs text-helper">per month</span>}
          </div>
        </button>
        <div className="flex items-center gap-3 md:pl-4 md:border-l border-line-soft">
          <form onSubmit={(e) => {
            e.preventDefault();
            patchItem(category.id, "clinical_work_category", category.required, category.period, "Clinical work minimum updated");
          }} className="flex items-center gap-2 max-md:hidden">
            <Label htmlFor={`target-${category.id}`} className="text-xs text-helper">Minimum</Label>
            <Input 
              id={`target-${category.id}`}
              type="number" min={0} max={100000} required className="w-20"
              aria-label={`Minimum for ${category.name}`}
              value={getDraft("clinical_work_category", category.id, category.required)}
              onChange={(e) => setDraft("clinical_work_category", category.id, e.target.value)}
            />
            <Button 
              type="submit"
              size="sm" variant="outline"
              disabled={busy || !isDraftDifferent("clinical_work_category", category.id, category.required) || getDraft("clinical_work_category", category.id, category.required).trim() === ""}
            >
              Save
            </Button>
          </form>
          <Button 
            variant="ghost" size="icon" className="h-8 w-8 text-status-foreground hover:bg-status"
            aria-label={`Delete ${category.name}`}
            disabled={busy || deleting}
            onClick={() => confirmDelete(category.id, "clinical_work_category", category.name)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {expanded && (
        <div className="bg-white p-4 border-t border-line-soft space-y-4">
          {subTypes.length === 0 ? (
            <p className="text-sm text-helper">No sub-types yet</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line-soft border border-line-soft rounded-lg">
              {subTypes.map((item: any) => (
                <li key={item.id} className="flex items-center justify-between p-2">
                  <span className="text-sm pl-2">{item.name}</span>
                  <Button 
                    variant="ghost" size="icon" className="h-8 w-8 text-status-foreground hover:bg-status"
                    aria-label={`Delete ${item.name}`}
                    disabled={busy || deleting}
                    onClick={() => confirmDelete(item.id, "clinical_work_subtype", item.name)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={handleAddSubType} className="flex items-end gap-2 max-w-sm">
            <div className="space-y-1 flex-1">
              <Label htmlFor={`add-subtype-${category.id}`} className="text-xs font-semibold">Add sub-type</Label>
              <Input 
                id={`add-subtype-${category.id}`}
                required maxLength={160}
                value={newSubTypeName} onChange={e => setNewSubTypeName(e.target.value)}
              />
            </div>
            <Button type="submit" variant="secondary" disabled={busy}>Add log option</Button>
          </form>
        </div>
      )}
    </div>
  );
}
