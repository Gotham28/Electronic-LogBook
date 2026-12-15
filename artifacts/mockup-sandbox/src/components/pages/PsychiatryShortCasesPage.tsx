import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  PSYCHIATRY_UNITS, SHORT_CASE_ACTIVITIES, SHORT_CASE_CATEGORY, SHORT_CASE_REFERRALS, SHORT_CASE_SETTINGS, SHORT_CASE_TAGS,
  resolvePsychiatryDiagnosis, psychiatryDiagnosisLabel, psychiatryAdditionalDiagnosisLimit, psychiatryDiagnosisTextLimit,
  readPsychiatryAdditionalDiagnoses, isPsychiatryShortCase, psychiatryActivityLabel, normalizePsychiatryOther,
  psychiatryOtherPrefix, psychiatryOtherTextLimit, psychiatryOtherMaxCount, type PsychiatryShortCase,
} from "@workspace/api-zod";
import { FreshFormSection, FreshFormShell } from "@/components/forms/FreshFormShell";
import { useIsMobile } from "@/hooks/use-mobile";
import { Chapter06DiagnosisPicker } from "@/components/Chapter06DiagnosisPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiGet, apiPatch, apiPost } from "@/lib/apiClient";
import { localDateValue } from "@/lib/quarterly-appraisal";
import { statusBadgeClasses } from "@/lib/status-styles";
import { cn } from "@/lib/utils";
import { useCurrentUser } from "@/hooks/use-current-user";
import { executePendingCreateReturn, readPendingCreateReturn, type PendingCreateReturn } from "@/lib/log-create-navigation";

export const SHORT_CASES_PATH = "/psychiatry/short-cases";

type CaseEntry = {
  id: number;
  category: string;
  date: string;
  patientAge: string;
  patientGender: "male" | "female" | "other";
  diagnosisFinal: string;
  supervisorId: number;
  supervisorName: string | null;
  managementPlan: string | null;
  learningPoints: string | null;
  facultyRemarks: string | null;
  status: "pending" | "verified" | "rejected";
  customFields: Record<string, string>;
};

type Form = Omit<PsychiatryShortCase, "unit"> & {
  unit: NonNullable<PsychiatryShortCase["unit"]> | "";
  additionalDiagnosisCodes: string[];
  medicalDiagnosis: string;
  age: string;
  sex: CaseEntry["patientGender"] | "";
  consultant: string;
  learningPoint: string;
};
const initialForm: Form = {
  seenIn: "OPD",
  diagnosisCode: "",
  additionalDiagnosisCodes: [],
  medicalDiagnosis: "",
  tags: [],
  activities: [],
  referredFrom: "",
  unit: "",
  age: "",
  sex: "",
  consultant: "",
  learningPoint: "",
};
const shortCaseSections = [
  { id: "short-case-patient", label: "Patient & setting" },
  { id: "short-case-diagnosis", label: "Diagnosis" },
  { id: "short-case-activities", label: "Clinical tags & activities" },
  { id: "short-case-consultant", label: "Unit & consultant" },
];
const statusLabels = { pending: "Pending", verified: "Verified", rejected: "Returned" };
const selectStyle = "h-10 w-full rounded-xl border border-line-soft bg-white px-3 text-base text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-ring/20 sm:text-sm";
const inputStyle = "rounded-xl border-line-soft bg-white focus-visible:border-forest";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1.5 text-sm font-medium text-ink"><span>{label}</span>{children}</label>;
}

function Chips<T extends string>({ label, options, selected, onToggle, allowOther = false }: { label: string; options: readonly T[]; selected: readonly T[]; onToggle: (value: T) => void; allowOther?: boolean }) {
  const [otherText, setOtherText] = useState("");
  const [otherError, setOtherError] = useState("");
  const customSelected = allowOther ? selected.filter((item) => !options.includes(item) && item.startsWith(psychiatryOtherPrefix)) : [];
  function addOther() {
    const trimmed = otherText.trim();
    if (!trimmed) return;
    if (trimmed.includes(",")) { setOtherError("Commas are not allowed."); return; }
    if (trimmed.length > psychiatryOtherTextLimit) { setOtherError(`At most ${psychiatryOtherTextLimit} characters.`); return; }
    const next = `${psychiatryOtherPrefix}${trimmed}` as T;
    if (selected.includes(next)) { setOtherText(""); setOtherError(""); return; }
    if (selected.filter((item) => item.startsWith(psychiatryOtherPrefix)).length >= psychiatryOtherMaxCount) {
      setOtherError(`At most ${psychiatryOtherMaxCount} custom entries.`);
      return;
    }
    onToggle(next);
    setOtherText("");
    setOtherError("");
  }
  return <fieldset className="space-y-2"><legend className="text-sm font-semibold text-ink">{label}</legend>
    <div className="flex flex-wrap gap-2">{[...options, ...customSelected].map((option) => <button key={option} type="button" aria-pressed={selected.includes(option)} onClick={() => onToggle(option)}
      className="fp-chip rounded-full border border-line-soft bg-white px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:bg-mist aria-pressed:border-forest aria-pressed:bg-forest aria-pressed:text-white sm:px-3.5 sm:text-sm">
      {psychiatryActivityLabel(option)}
    </button>)}</div>
    {allowOther && <div className="space-y-1 pt-1">
      <div className="flex gap-2">
        <Input
          className={cn("h-9 max-w-xs", inputStyle)}
          placeholder="Add other"
          aria-label={`Add other ${label.toLowerCase()}`}
          maxLength={psychiatryOtherTextLimit}
          value={otherText}
          onChange={(event) => { setOtherText(event.target.value); if (otherError) setOtherError(""); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addOther(); } }}
        />
        <Button type="button" variant="outline" size="sm" className="border-line-soft text-forest hover:bg-mist" onClick={addOther}>Add</Button>
      </div>
      {otherError && <p role="alert" className="text-xs font-medium text-terracotta">{otherError}</p>}
    </div>}
  </fieldset>;
}

function toggle<T>(current: T[], value: T) {
  return current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
}

function parseStoredChips(raw: string | undefined, allowed: readonly string[]) {
  return (raw ?? "")
    .split(", ")
    .map((item) => item.trim())
    .filter((item) => allowed.includes(item) || Boolean(normalizePsychiatryOther(item)));
}

function formatChipList(raw?: string) {
  return raw ? raw.split(", ").map(psychiatryActivityLabel).join(", ") : "";
}

function formFor(entry?: CaseEntry): Form {
  if (!entry) return initialForm;
  const values = entry.customFields;
  return {
    seenIn: SHORT_CASE_SETTINGS.find((option) => option === values.psychiatrySeenIn) ?? "OPD",
    diagnosisCode: values.psychiatryDiagnosisCode ?? "",
    additionalDiagnosisCodes: readPsychiatryAdditionalDiagnoses(values.psychiatryAdditionalDiagnosisCodes),
    medicalDiagnosis: values.psychiatryMedicalDiagnosis ?? "",
    tags: parseStoredChips(values.psychiatryTags, SHORT_CASE_TAGS),
    activities: parseStoredChips(values.psychiatryActivities, SHORT_CASE_ACTIVITIES),
    referredFrom: SHORT_CASE_REFERRALS.find((option) => option === values.psychiatryReferredFrom) ?? "",
    unit: PSYCHIATRY_UNITS.find((option) => option === values.psychiatryUnit) ?? "",
    age: entry.patientAge, sex: entry.patientGender,
    consultant: values.psychiatryConsultantId ?? String(entry.supervisorId ?? ""), learningPoint: entry.learningPoints ?? "",
  };
}

function ShortCaseForm({ entry, studentId, departmentId, createReturn = null, onSave }: { entry?: CaseEntry; studentId: number; departmentId: number; createReturn?: PendingCreateReturn | null; onSave: () => void }) {
  const [, navigate] = useLocation();
  const isMobile = useIsMobile();
  const [pendingCreateReturn] = useState<PendingCreateReturn | null>(() => (
    isMobile && !entry ? createReturn : null
  ));
  const [form, setForm] = useState(() => formFor(entry));
  const [faculty, setFaculty] = useState<Array<{ id: number; name?: string; fullName?: string }> | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const facultyController = useRef<AbortController | null>(null);
  const loadFaculty = useCallback(async () => {
    facultyController.current?.abort();
    const controller = new AbortController();
    facultyController.current = controller;
    setError("");
    try {
      const result = await apiGet<NonNullable<typeof faculty>>(`/api/departments/${departmentId}/professors`, { signal: controller.signal });
      if (!controller.signal.aborted) setFaculty(result);
    } catch {
      if (!controller.signal.aborted) setError("Unable to load consultants. Try again.");
    }
  }, [departmentId]);
  useEffect(() => {
    void loadFaculty();
    return () => facultyController.current?.abort();
  }, [loadFaculty]);

  function update<K extends keyof Form>(key: K, value: Form[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !faculty) return;
    const diagnosis = resolvePsychiatryDiagnosis(form.diagnosisCode);
    if (!diagnosis || form.additionalDiagnosisCodes.some((code) => !resolvePsychiatryDiagnosis(code))) {
      setError("Choose or enter a diagnosis for each psychiatric diagnosis field."); return;
    }
    if (!form.unit) {
      setError("Select a unit."); return;
    }
    const endpoint = `/api/students/${studentId}/case-logs`;
    const payload = {
      date: entry?.date ?? localDateValue(), category: SHORT_CASE_CATEGORY,
      patientAge: form.age, patientGender: form.sex,
      supervisorId: Number(form.consultant), diagnosisFinal: psychiatryDiagnosisLabel(diagnosis),
      ...(entry?.managementPlan != null ? { managementPlan: entry.managementPlan } : {}),
      learningPoints: form.learningPoint,
      psychiatryShortCase: { seenIn: form.seenIn, diagnosisCode: diagnosis.code, additionalDiagnosisCodes: form.additionalDiagnosisCodes,
        medicalDiagnosis: form.medicalDiagnosis, tags: form.tags, activities: form.activities, referredFrom: form.referredFrom, unit: form.unit },
    };
    setSaving(true);
    setError("");
    try {
      if (entry) await apiPatch(`${endpoint}/${entry.id}`, payload);
      else await apiPost(endpoint, payload);
      onSave();
      navigate(SHORT_CASES_PATH);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Unable to save the short case. Your changes are still in the form.");
      setSaving(false);
    }
  }

  const cancel = isMobile && !entry && pendingCreateReturn ? (
    <Button
      type="button"
      variant="outline"
      className="fp-btn fp-btn--ghost border-line-soft text-forest hover:bg-mist"
      onClick={() => {
        if (executePendingCreateReturn(pendingCreateReturn) === "skipped") {
          navigate(SHORT_CASES_PATH);
        }
      }}
    >
      Cancel
    </Button>
  ) : (
    <Button variant="outline" className="fp-btn fp-btn--ghost border-line-soft text-forest hover:bg-mist" asChild><Link href={SHORT_CASES_PATH}>Cancel</Link></Button>
  );

  return <FreshFormShell
    mobile={isMobile}
    sections={shortCaseSections}
    formClassName="fp-psychiatry-form mt-6 w-full max-w-3xl space-y-6 rounded-2xl border border-line-soft bg-white p-5 shadow-[0_12px_32px_color-mix(in_srgb,var(--gothos-forest)_5%,transparent)] sm:p-6"
    onSubmit={save}
    page={{
      heading: (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="page-eyebrow mb-1">New entry</p>
            <h1 className="page-title font-display font-bold tracking-tight">{entry ? "Edit short case" : "Add short case"}</h1>
          </div>
          {!isMobile && cancel}
        </div>
      ),
      notice: entry?.status === "verified" && <p role="status" className="mt-4 max-w-3xl rounded-xl border border-ochre-border bg-ochre-soft p-3.5 text-sm text-ink">Editing a verified entry sends it back for verification.</p>,
      footer: (
        <div className="fp-psychiatry-form-actions border-t border-line-soft pt-4">
          {isMobile && cancel}
          <Button type="submit" disabled={saving || !faculty} className="fp-btn min-h-11 bg-forest text-white hover:bg-deep">{saving ? "Saving…" : "Save"}</Button>
        </div>
      ),
    }}
  >
      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-terracotta-border bg-terracotta-soft p-3.5 text-sm text-terracotta"><span>{error}</span>{!faculty && <Button type="button" variant="outline" size="sm" onClick={() => void loadFaculty()}>Retry</Button>}</div>}
      {entry?.facultyRemarks && <p className="rounded-xl border border-ochre-border bg-ochre-soft p-3.5 text-sm text-ink">{entry.facultyRemarks}</p>}
    <FreshFormSection mobile={isMobile} section={shortCaseSections[0]}>
      <section className="fp-psychiatry-section-content space-y-4">
        <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-helper">Patient &amp; setting</h2>
        <Chips label="Seen in" options={SHORT_CASE_SETTINGS} selected={[form.seenIn]} onToggle={(value) => update("seenIn", value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Age"><Input className={inputStyle} required type="number" min={0} step={1} value={form.age} onChange={(event) => update("age", event.target.value)} /></Field>
          <Field label="Sex"><select required className={selectStyle} value={form.sex} onChange={(event) => update("sex", event.target.value as Form["sex"])}>
            <option value="">Select</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
          </select></Field>
        </div>
      </section>
    </FreshFormSection>
    <FreshFormSection mobile={isMobile} section={shortCaseSections[1]}>
      <section className="fp-psychiatry-section-content space-y-4 border-t border-line-soft pt-5">
        <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-helper">Diagnosis</h2>
        <Chapter06DiagnosisPicker code={form.diagnosisCode} onSelect={(code) => update("diagnosisCode", code)} />
        {form.additionalDiagnosisCodes.map((code, index) => <fieldset key={index} className="space-y-3 rounded-xl border border-line-soft bg-mist/40 p-4">
          <legend className="px-1 text-sm font-semibold text-ink">Additional diagnosis {index + 1}</legend>
          <Chapter06DiagnosisPicker code={code} onSelect={(next) => update("additionalDiagnosisCodes", form.additionalDiagnosisCodes.map((item, position) => position === index ? next : item))} />
          <Button type="button" variant="ghost" size="sm" className="text-soft-ink hover:bg-white hover:text-terracotta" onClick={() => update("additionalDiagnosisCodes", form.additionalDiagnosisCodes.filter((_, position) => position !== index))}>Remove diagnosis</Button>
        </fieldset>)}
        <Button type="button" variant="outline" className="border-line-soft text-forest hover:bg-mist" disabled={form.additionalDiagnosisCodes.length >= psychiatryAdditionalDiagnosisLimit}
          onClick={() => update("additionalDiagnosisCodes", [...form.additionalDiagnosisCodes, ""])}>Add another psychiatric diagnosis</Button>
        <Field label="Medical diagnosis (optional)"><Input className={inputStyle} value={form.medicalDiagnosis} maxLength={psychiatryDiagnosisTextLimit} onChange={(event) => update("medicalDiagnosis", event.target.value)} /></Field>
      </section>
    </FreshFormSection>
    <FreshFormSection mobile={isMobile} section={shortCaseSections[2]}>
      <section className="fp-psychiatry-section-content space-y-4 border-t border-line-soft pt-5">
        <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-helper">Clinical tags &amp; activities</h2>
        <Chips label="Tags" options={SHORT_CASE_TAGS} selected={form.tags} onToggle={(value) => update("tags", toggle(form.tags, value))} allowOther />
        <Chips label="What you did" options={SHORT_CASE_ACTIVITIES} selected={form.activities} onToggle={(value) => update("activities", toggle(form.activities, value))} allowOther />
        <Field label="Referred from (optional)"><select className={selectStyle} value={form.referredFrom} onChange={(event) => update("referredFrom", event.target.value as Form["referredFrom"])}>
          <option value="">Select</option>{SHORT_CASE_REFERRALS.map((name) => <option key={name}>{name}</option>)}
        </select></Field>
        {entry?.managementPlan && (
          <dl className="rounded-xl border border-line-soft bg-mist/50 p-3.5 text-sm">
            <dt className="text-[11px] font-bold uppercase tracking-wide text-helper">Management plan (earlier entry)</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-ink">{entry.managementPlan}</dd>
          </dl>
        )}
        <Field label="Management / learning outcome"><Textarea className={inputStyle} maxLength={4000} value={form.learningPoint} onChange={(event) => update("learningPoint", event.target.value)} /></Field>
      </section>
    </FreshFormSection>
    <FreshFormSection mobile={isMobile} section={shortCaseSections[3]}>
      <section className="fp-psychiatry-section-content space-y-4 border-t border-line-soft pt-5">
        <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-helper">Unit &amp; consultant</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Field label="Unit"><select required className={selectStyle} value={form.unit} onChange={(event) => update("unit", event.target.value as Form["unit"])}>
              <option value="">Select a unit</option>{PSYCHIATRY_UNITS.map((name) => <option key={name} value={name}>{name}</option>)}
            </select></Field>
            <p className="text-xs text-helper">Verified by the unit chief.</p>
          </div>
          <Field label="Consultant"><select required className={selectStyle} value={form.consultant} onChange={(event) => update("consultant", event.target.value)}>
            <option value="">{faculty ? "Select a consultant" : "Loading consultants…"}</option>
            {faculty?.map((person) => <option value={person.id} key={person.id}>{person.name ?? person.fullName}</option>)}
          </select></Field>
        </div>
      </section>
    </FreshFormSection>
  </FreshFormShell>;
}

export function PsychiatryShortCasesPage({ mode = "list", entryId, createReturn, onSave }: { mode?: "list" | "add" | "edit"; entryId?: number; createReturn?: PendingCreateReturn | null; onSave: () => void }) {
  const user = useCurrentUser();
  const isMobile = useIsMobile();
  const studentId = user?.studentProfileId;
  const departmentId = user?.departmentId;
  const [entries, setEntries] = useState<CaseEntry[] | null>(null);
  const [error, setError] = useState("");
  const loadController = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!studentId || mode === "add") return;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setError("");
    try {
      const data = await apiGet<{ caseLogs: CaseEntry[] }>(`/api/students/${studentId}/logs`, { signal: controller.signal });
      if (!controller.signal.aborted) setEntries(data.caseLogs.filter(isPsychiatryShortCase));
    } catch {
      if (!controller.signal.aborted) setError("Unable to load your short cases. Try again.");
    }
  }, [studentId, mode]);
  useEffect(() => {
    void load();
    return () => loadController.current?.abort();
  }, [load]);

  if (!studentId || !departmentId || user?.isDemoMode) return <p role="alert" className="text-terracotta">An active resident account is required.</p>;
  const entry = entries?.find((row) => row.id === entryId);
  const resolvedCreateReturn = mode === "add" && isMobile
    ? (createReturn !== undefined ? createReturn : readPendingCreateReturn("psychiatry-entry", `${SHORT_CASES_PATH}/new`))
    : null;
  return <section className="text-ink">
    {mode === "add" ? <ShortCaseForm studentId={studentId} departmentId={departmentId} createReturn={resolvedCreateReturn} onSave={onSave} /> : error ? <div className="space-y-3 rounded-2xl border border-terracotta-border bg-terracotta-soft p-4"><p role="alert" className="text-sm text-terracotta">{error}</p><Button type="button" variant="outline" size="sm" onClick={() => void load()}>Retry</Button></div> : mode === "edit" ? (
      entries === null ? <p role="status" className="text-sm text-helper">Loading short case…</p> : entry ?
        <ShortCaseForm key={entry.id} entry={entry} studentId={studentId} departmentId={departmentId} onSave={onSave} /> :
        <p role="alert" className="text-sm text-ink">This short case is unavailable for editing. <Link className="font-semibold text-forest underline" href={SHORT_CASES_PATH}>Return to Short cases</Link></p>
    ) : <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="page-eyebrow mb-1">Clinical</p>
          <h1 className="page-title font-display font-bold tracking-tight">Short cases</h1>
        </div>
        <Button asChild className="bg-forest text-white hover:bg-deep"><Link href={`${SHORT_CASES_PATH}/new`}>Add short case</Link></Button>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line-soft bg-white shadow-[0_8px_24px_color-mix(in_srgb,var(--gothos-forest)_4%,transparent)]">
        {entries === null ? <p role="status" className="p-4 text-sm text-helper">Loading short cases…</p> : entries.length === 0 ? <p className="p-4 text-sm text-helper">Nothing here yet.</p> :
          <>
            <div className="space-y-3 p-3 md:hidden">
              {entries.map((row) => (
                <article key={row.id} className="rounded-xl border border-line-soft bg-mist/25 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-helper">{row.date}</span>
                    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold", statusBadgeClasses(row.status))}>{statusLabels[row.status]}</span>
                  </div>
                  <dl className="mt-3 space-y-2.5 text-sm">
                    <div className="min-w-0">
                      <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Diagnosis</dt>
                      <dd className="mt-0.5 break-words font-medium text-ink">{row.diagnosisFinal}</dd>
                    </div>
                    {row.customFields.psychiatrySeenIn && (
                      <div className="min-w-0">
                        <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Seen in</dt>
                        <dd className="mt-0.5 text-ink">{row.customFields.psychiatrySeenIn}</dd>
                      </div>
                    )}
                    {formatChipList(row.customFields.psychiatryTags) && (
                      <div className="min-w-0">
                        <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Tags</dt>
                        <dd className="mt-0.5 break-words text-ink">{formatChipList(row.customFields.psychiatryTags)}</dd>
                      </div>
                    )}
                    {formatChipList(row.customFields.psychiatryActivities) && (
                      <div className="min-w-0">
                        <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">What you did</dt>
                        <dd className="mt-0.5 break-words text-ink">{formatChipList(row.customFields.psychiatryActivities)}</dd>
                      </div>
                    )}
                  </dl>
                  <div className="mt-3 border-t border-line-soft pt-3">
                    <Link className="inline-flex min-h-10 items-center text-sm font-semibold text-forest underline-offset-4 hover:underline" href={`${SHORT_CASES_PATH}/${row.id}/edit`}>{row.status === "rejected" ? "Revise" : "Edit"}</Link>
                  </div>
                </article>
              ))}
            </div>
            <table className="hidden w-full text-left text-sm md:table">
              <thead className="bg-mist/80 text-[11px] font-bold uppercase tracking-[0.1em] text-forest">
                <tr>{["Date", "Seen in", "Diagnosis", "Tags", "What you did", "Status", "Actions"].map((label) => <th key={label} scope="col" className="px-4 py-3">{label}</th>)}</tr>
              </thead>
              <tbody>{entries.map((row) => <tr key={row.id} className="border-t border-line-soft/70 align-top transition-colors hover:bg-mist/40">
                <td className="whitespace-nowrap px-4 py-3 text-ink">{row.date}</td>
                <td className="px-4 py-3 text-ink">{row.customFields.psychiatrySeenIn}</td>
                <td className="px-4 py-3 font-medium text-ink">{row.diagnosisFinal}</td>
                <td className="px-4 py-3 text-soft-ink">{formatChipList(row.customFields.psychiatryTags)}</td>
                <td className="px-4 py-3 text-soft-ink">{formatChipList(row.customFields.psychiatryActivities)}</td>
                <td className="px-4 py-3"><span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold", statusBadgeClasses(row.status))}>{statusLabels[row.status]}</span></td>
                <td className="px-4 py-3"><Link className="font-semibold text-forest underline-offset-4 hover:underline" href={`${SHORT_CASES_PATH}/${row.id}/edit`}>{row.status === "rejected" ? "Revise" : "Edit"}</Link></td>
              </tr>)}</tbody>
            </table>
          </>}
      </div>
    </>}
  </section>;
}
