import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Activity, ArrowRight, Bell, BookOpen, BookOpenCheck, CalendarDays, ChartNoAxesCombined, ChevronDown, ChevronRight, ClipboardList, FileText, Home, LogOut, Menu, Plus, Printer, RotateCcw, Stethoscope, X } from "lucide-react";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  PSYCHIATRY_BASE, PSYCHIATRY_ICUS, PSYCHIATRY_OPD_LOCATIONS, psychiatryFieldVisible, psychiatryNavigation, psychiatryPages, psychiatryPresentedByMe,
  psychiatryDiagnosisLabel, psychiatrySessionTitle, resolvePsychiatryDiagnosis, longCaseAdditionalDiagnosisFields, psychiatryActivityLabel,
  psychiatryAdditionalDiagnosisLimit, psychiatryOtherMaxCount, psychiatryOtherPrefix, psychiatryOtherTextLimit,
  normalizePsychiatryOpdLocation, SHORT_CASE_ACTIVITIES, SHORT_CASE_REFERRALS, SHORT_CASE_TAGS, isPsychiatryShortCase,
  type PsychiatryDiagnosisRow, type PsychiatryField, type PsychiatryPage, type PsychiatryValues,
} from "@workspace/api-zod";
import { apiGet, apiPatch, apiPost } from "@/lib/apiClient";
import { useDepartment } from "@/lib/department-context";
import { useCurrentUser } from "@/hooks/use-current-user";
import { localDateValue } from "@/lib/quarterly-appraisal";
import { formatLogbookDate } from "@/lib/logbook-config";
import { cn } from "@/lib/utils";
import { statusBadgeClasses } from "@/lib/status-styles";
import { Chapter06DiagnosisPicker } from "@/components/Chapter06DiagnosisPicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { ThesisPageView } from "@/components/pages/ThesisPage";
import { PostingsPage } from "@/components/pages/PostingsPage";
import { PsychiatryShortCasesPage, SHORT_CASES_PATH } from "@/components/pages/PsychiatryShortCasesPage";
import { UnitChiefsPanel } from "@/components/pages/PsychiatryUnitChiefs";
import { PsychiatryAddSheet } from "@/components/pages/PsychiatryAddSheet";

type Diagnosis = { code: string; title: string; uri: string };
type StoredRow = Partial<PsychiatryDiagnosisRow> & { diagnosis: Diagnosis; additionalDiagnoses?: Diagnosis[] };
type Entry = {
  id: number; section: string; values: Record<string, string | string[] | Diagnosis>; diagnosisRows: StoredRow[]; month?: string;
  status: "draft" | "pending" | "verified" | "rejected" | "recorded"; reviewNote?: string; own?: boolean;
  reviewerId?: number; reviewerName?: string; reviewerRole?: string;
  consultantId?: number | null; consultantName?: string;
  previousVerifiedBy?: number | null; previousVerifiedByName?: string; previousVerifiedAt?: string | null;
  attendeeNames?: string[]; attendeeIds?: number[];
  facultyAttendeeNames?: string[]; pgAttendeeNames?: string[]; facultyAttendeeIds?: number[]; pgAttendeeIds?: number[];
  coPresenter?: boolean; coPresenterNames?: string[]; facultyCoPresenterNames?: string[]; coPresenterIds?: number[]; facultyCoPresenterIds?: number[];
  revision: number; residentName?: string;
};
type Roster = Array<{ id: number; name: string; role: string }>;
type ResidentData = { caseLogs: Array<{ id: number; category: string; status: string; customFields?: Record<string, string>;
  date: string; patientAge: string; patientGender: string; diagnosisFinal: string; supervisorName?: string;
  managementPlan?: string; learningPoints?: string }>;
  profile: { collegeName?: string | null; registrationNumber: string | null; joiningYear: string | null; mentorName: string | null; dateOfJoining: string | null } };
type ReportPosting = { id: number; ward: string; startDate: string; endDate: string; supervisorName: string | null; status: string };
type Thesis = { protocolStatus: string; midTermStatus: string; finalSubmissionStatus: string; iecClearanceDate: string | null };
const endpoint = "/api/psychiatry";
const box = "rounded-2xl border border-line-soft bg-white p-5 shadow-[0_12px_32px_color-mix(in_srgb,var(--gothos-forest)_5%,transparent)]";
const selectStyle = "h-10 w-full rounded-xl border border-line-soft bg-white px-3 text-base text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-ring/20 sm:text-sm";
const inputStyle = "rounded-xl border-line-soft bg-white focus-visible:border-forest";
const compactFieldKeys = new Set(["age", "sex", "date", "month", "unit", "reviewerId"]);
const entryLink = (section: string) => `${PSYCHIATRY_BASE}/${section}`;
const parentSection = (section: string) => section.startsWith("psy-") ? "psy" : section;
const defaultDiagnosisRow: PsychiatryDiagnosisRow = { diagnosisCode: "", additionalDiagnosisCodes: [], medical: "", count: 1, visit: "Fresh", location: "", tags: [], department: "Medicine", icu: "" };
const blankMonthlyRow = (page: PsychiatryPage): PsychiatryDiagnosisRow => page.monthly === "tally" ? { ...defaultDiagnosisRow, visit: undefined } : defaultDiagnosisRow;
const visitCountOptions = Array.from({ length: 51 }, (_, index) => String(index));
type MonthlyFormRow = { key: number; value: PsychiatryDiagnosisRow; fresh: number; review: number };
const reviewLabels = { draft: "Draft", pending: "Pending", verified: "Verified", rejected: "Returned", recorded: "Recorded" };
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const canEditEntry = (row: Entry, page = psychiatryPages[row.section]) =>
  Boolean(row.own && (row.status !== "verified" || page?.review));
const monthlyEntryLink = (row: Entry) => `${entryLink(row.section)}/${row.id}${canEditEntry(row) ? "/edit" : ""}`;

function Heading({ title, help, action }: { title: string; help?: string; action?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0">
    {help && <p className="page-eyebrow mb-1">{help}</p>}
    <h1 className="page-title font-display font-bold tracking-tight">{title}</h1>
  </div>{action}</div>;
}

function Flag({ status, monthly, shared }: { status: Entry["status"]; monthly?: boolean; shared?: boolean }) {
  const name = status === "verified" ? monthly ? "Signed" : shared ? "Chair verified" : "Verified" : reviewLabels[status];
  const toneKey = status === "recorded" ? "verified" : status === "draft" ? "pending" : status;
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold", statusBadgeClasses(toneKey))}>{name}</span>;
}

function display(value: unknown): ReactNode {
  if (Array.isArray(value)) return value.map((item) => typeof item === "string" ? psychiatryActivityLabel(item) : String(item)).join(", ");
  if (value && typeof value === "object" && "code" in value && "title" in value && "uri" in value) return psychiatryDiagnosisLabel(value as Diagnosis);
  if (typeof value === "string") return value.startsWith(psychiatryOtherPrefix) ? psychiatryActivityLabel(value) : value;
  if (typeof value === "number") return value;
  return "—";
}

function formatMonthlyTableRows(rows: StoredRow[]) {
  return rows.map((row) => ({
    ...row,
    diagnosis: row.additionalDiagnoses?.length
      ? [row.diagnosis, ...row.additionalDiagnoses].map(psychiatryDiagnosisLabel).join("; ")
      : row.diagnosis,
    department: [row.department, row.icu].filter(Boolean).join(" · "),
  }));
}

function tableCell(key: string, row: Record<string, unknown>) {
  if (key === "status" && typeof row.status === "string" && row.status in reviewLabels) {
    return <Flag status={row.status as Entry["status"]} monthly={Boolean(row.monthly)} shared={Boolean(row.shared)} />;
  }
  if (key === "role" && row.coPresenter === true) {
    return <span className="inline-flex items-center whitespace-nowrap rounded-full border border-line-soft bg-mist px-2.5 py-0.5 text-xs font-semibold text-forest">Co-presented</span>;
  }
  return display(row[key]);
}

function Table({ columns, rows, actions }: { columns: PsychiatryPage["columns"]; rows: Array<{ id?: number; [key: string]: unknown }>; actions?: (id: number) => ReactNode }) {
  return <div className="overflow-x-auto rounded-2xl border border-line-soft bg-white shadow-[0_8px_24px_color-mix(in_srgb,var(--gothos-forest)_4%,transparent)]">
    <div className="space-y-3 p-3 md:hidden print:hidden">{!rows.length ? <p className="p-3 text-sm text-helper">Nothing here yet.</p> : rows.map((row, index) => <article key={row.id ?? index} className="rounded-xl border border-line-soft bg-mist/25 p-4"><dl className="space-y-2.5">{columns.map(([key, title]) => <div key={key} className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">{title}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{tableCell(key, row)}</dd></div>)}</dl>{actions && row.id !== undefined && <div className="mt-4 border-t border-line-soft pt-3">{actions(row.id)}</div>}</article>)}</div>
    <table className="hidden w-full text-left text-sm md:table print:table"><thead className="bg-mist/80 text-[11px] font-bold uppercase tracking-[0.1em] text-forest"><tr>
      {columns.map(([key, title]) => <th className="px-4 py-3" key={key} scope="col">{title}</th>)}{actions && <th scope="col" className="sr-only">Actions</th>}
    </tr></thead><tbody>
      {!rows.length ? <tr><td colSpan={columns.length + Number(Boolean(actions))} className="px-4 py-6 text-sm text-helper">Nothing here yet.</td></tr> : rows.map((row, index) => <tr key={row.id ?? index} className="border-t border-line-soft/70 align-top transition-colors hover:bg-mist/40">
        {columns.map(([key]) => <td key={key} className="px-4 py-3 text-ink">{tableCell(key, row)}</td>)}
        {actions && <td className="px-4 py-3">{row.id !== undefined && actions(row.id)}</td>}
      </tr>)}
    </tbody></table>
  </div>;
}

function entryRow(entry: Entry, page: PsychiatryPage) {
  const title = psychiatrySessionTitle(entry.values);
  const reviewerName = page.reviewer === "hod" && entry.reviewerName
    ? `${entry.status === "verified" ? "Verified by" : "To be verified by"} ${entry.reviewerName}`
    : entry.reviewerName;
  return { ...entry.values, ...(title !== undefined ? { topic: title } : {}), id: entry.id, status: entry.status, monthly: Boolean(page.monthly), shared: page.shared, reviewerName,
    attendeeCount: entry.attendeeNames?.length, attendeeNames: entry.attendeeNames, coPresenter: entry.coPresenter,
    role: page.shared ? entry.own ? entry.values.role ?? (entry.section === "a_intern" ? "Conducted" : "Presented") : entry.coPresenter ? "Co-presented" : entry.own === false ? "Attended" : undefined : entry.values.role,
    period: entry.values.month || ([entry.values.admittedAt, entry.values.dischargedAt].filter(Boolean).join(" – ") || entry.values.date || undefined),
  };
}

function WorkList({ section, page, records }: { section: string; page: PsychiatryPage; records: Entry[] }) {
  const [monthFilter, setMonthFilter] = useState("");
  const [departmentWide, setDepartmentWide] = useState(false);
  const [departmentRecords, setDepartmentRecords] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!departmentWide || !page.shared) return;
    const controller = new AbortController();
    apiGet<Entry[]>(`${endpoint}/entries?view=department&section=${encodeURIComponent(section)}`, { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) setDepartmentRecords(rows); })
      .catch(() => { if (!controller.signal.aborted) setError("Unable to load department sessions."); });
    return () => controller.abort();
  }, [departmentWide, page.shared, section]);

  const hasMonthlyRows = Boolean(page.monthly) && page.monthly !== "signoff";
  const monthCards = hasMonthlyRows ? records.filter((entry) => !monthFilter || monthFilter === entry.month).map((entry) => {
    const rows = entry.diagnosisRows;
    const sum = (visit?: string) => rows.filter((row) => !visit || row.visit === visit).reduce((total, row) => total + (row.count ?? 0), 0);
    return <article className={`${box} space-y-4`} key={entry.id}>
      <header className="flex flex-wrap items-center justify-between gap-2"><div>
        <h2 className="font-display text-lg font-semibold text-ink">{entry.month && monthLabel(entry.month)}</h2>
        <p className="text-sm text-helper">{page.monthly === "counts" ? `Fresh ${sum("Fresh")} · Review ${sum("Review")}` : page.monthly === "tally" ? `${sum()} cases` : `${sum()} ${section === "cl" ? "referrals" : "emergencies"}`}</p>
      </div><div className="flex items-center gap-3"><Flag status={entry.status} monthly /><Link className="inline-flex min-h-11 items-center text-sm font-semibold text-forest underline-offset-4 hover:underline" href={monthlyEntryLink(entry)}>{canEditEntry(entry, page) ? "Edit" : "View"}</Link></div></header>
      {entry.reviewNote && <p className="rounded-xl border border-ochre-border bg-ochre-soft p-3 text-sm text-ink">{entry.reviewNote}</p>}
      <Table columns={page.columns} rows={formatMonthlyTableRows(rows)} />
    </article>;
  }) : null;
  const tableRows = departmentWide ? (departmentRecords ?? []).map((entry) => records.find((row) => row.id === entry.id) ?? entry) : records;
  const activeRecords = records.filter((entry) => entry.status !== "rejected");
  const presented = section === "a_intern"
    ? activeRecords.filter((entry) => entry.own).length
    : activeRecords.filter((entry) => psychiatryPresentedByMe(entry)).length;
  const attended = section === "a_cme"
    ? activeRecords.length - presented
    : activeRecords.filter((entry) => !entry.own && !entry.coPresenter).length;
  return <div className="space-y-4">
    <Heading title={page.title} help={hasMonthlyRows ? page.title : undefined} action={<Button className="bg-forest text-white hover:bg-deep" asChild><Link href={`${entryLink(section)}/new`}>{page.add}</Link></Button>} />
    {(hasMonthlyRows && records.length > 0) || page.shared ? (
      <div className="flex flex-wrap items-end justify-between gap-3">
        {hasMonthlyRows && records.length > 0 && (
          <label className="block w-full max-w-xs space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-[0.12em] text-helper">Find a month</span>
            <select className={selectStyle} value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)}>
              <option value="">All months</option>
              {records.flatMap(({ month }) => month ? [month] : []).sort().reverse().map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}
            </select>
          </label>
        )}
        {page.shared && (
          <div className="inline-flex rounded-xl border border-line-soft bg-white p-1 print:hidden">
            <button
              type="button"
              onClick={() => setDepartmentWide(false)}
              className={cn("rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors", !departmentWide ? "bg-forest text-white" : "text-soft-ink hover:bg-mist hover:text-forest")}
            >
              My logbook
            </button>
            <button
              type="button"
              onClick={() => { if (!departmentWide) { setError(""); setDepartmentRecords(null); setDepartmentWide(true); } }}
              className={cn("rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors", departmentWide ? "bg-forest text-white" : "text-soft-ink hover:bg-mist hover:text-forest")}
            >
              All department sessions
            </button>
          </div>
        )}
        {page.shared && (
          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full border border-line-soft bg-mist px-3 py-1 text-forest">
              {section === "a_cme" ? "Papers / posters" : section === "a_intern" ? "Conducted" : "Presented"} {presented}
            </span>
            <span className="rounded-full border border-line-soft bg-white px-3 py-1 text-soft-ink">
              Attended {attended}
            </span>
          </div>
        )}
      </div>
    ) : null}
    {hasMonthlyRows ? (monthCards?.length ? monthCards : <p className={cn(box, "text-sm text-helper")}>Nothing here yet.</p>) : departmentWide && error ? <p role="alert" className="rounded-xl border border-terracotta-border bg-terracotta-soft p-3 text-sm text-terracotta">{error}</p> : departmentWide && !departmentRecords ?
      <p role="status" className="text-sm text-helper">Loading department sessions…</p> : <Table columns={page.columns} rows={tableRows.map((entry) => entryRow(entry, page))}
        actions={(id) => {
          const row = page.shared ? records.find((entry) => entry.id === id) : undefined;
          const label = row?.coPresenter ? "Open co-presented session" : row && !row.own ? "Open attended session" : "Open";
          return <Link className="font-semibold text-forest underline-offset-4 hover:underline" href={`${entryLink(section)}/${id}`}>{label}</Link>;
        }} />}
  </div>;
}

function Chips({ label, options, selected, set, allowOther = false }: { label: string; options: Array<{ key: string; text: string }>; selected: string[]; set: (values: string[]) => void; allowOther?: boolean }) {
  const [otherText, setOtherText] = useState("");
  const [otherError, setOtherError] = useState("");
  const optionKeys = new Set(options.map(({ key }) => key));
  const customOptions = allowOther
    ? selected.filter((item) => !optionKeys.has(item) && item.startsWith(psychiatryOtherPrefix)).map((item) => ({ key: item, text: psychiatryActivityLabel(item) }))
    : [];
  function addOther() {
    const trimmed = otherText.trim();
    if (!trimmed) return;
    if (trimmed.includes(",")) { setOtherError("Commas are not allowed."); return; }
    if (trimmed.length > psychiatryOtherTextLimit) { setOtherError(`At most ${psychiatryOtherTextLimit} characters.`); return; }
    const next = `${psychiatryOtherPrefix}${trimmed}`;
    if (selected.includes(next)) { setOtherText(""); setOtherError(""); return; }
    if (selected.filter((item) => item.startsWith(psychiatryOtherPrefix)).length >= psychiatryOtherMaxCount) {
      setOtherError(`At most ${psychiatryOtherMaxCount} custom entries.`);
      return;
    }
    set([...selected, next]);
    setOtherText("");
    setOtherError("");
  }
  return <fieldset className="space-y-2"><legend className="text-sm font-semibold text-ink">{label}</legend><div className="flex flex-wrap gap-2">
    {[...options, ...customOptions].map(({ key, text }) => <button type="button" aria-pressed={selected.includes(key)} key={key} onClick={() => set(selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key])}
      className="rounded-full border border-line-soft bg-white px-3.5 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-mist aria-pressed:border-forest aria-pressed:bg-forest aria-pressed:text-white">{text}</button>)}
  </div>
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

function FormField({ field, value, set, roster, section, currentUserId }: { field: PsychiatryField; value: string | string[] | undefined; set: (value: string | string[]) => void; roster: Roster; section: string; currentUserId?: number }) {
  const radioName = useId();
  if (field.kind === "diagnosis") return <Chapter06DiagnosisPicker code={typeof value === "string" ? value : ""} onSelect={set} />;
  if (field.kind === "radio") return <fieldset className="space-y-2"><legend className="text-sm font-semibold text-ink">{field.label}</legend>
    <div className="flex flex-wrap gap-2">{field.choices?.map((choice) => <label key={choice} className="cursor-pointer rounded-full border border-line-soft bg-white px-3.5 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-mist has-checked:border-forest has-checked:bg-forest has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-ring/30">
      <input className="sr-only" type="radio" name={radioName} value={choice} checked={value === choice} onChange={() => set(choice)} />{choice}
    </label>)}</div></fieldset>;
  if (field.kind === "chips" || field.kind === "attendees") {
    const options = field.kind === "attendees"
      ? (field.key === "facultyAttendees" || field.key === "facultyCoPresenters"
        ? roster.filter((person) => person.role === "professor" || person.role === "hod")
        : roster.filter((person) => person.role === "student" && person.id !== currentUserId)
      ).map((person) => ({ key: String(person.id), text: person.name }))
      : (field.choices ?? []).map((choice) => ({ key: choice, text: psychiatryActivityLabel(choice) }));
    return <Chips label={field.label} options={options} selected={Array.isArray(value) ? value : []} set={set} allowOther={field.kind === "chips"} />;
  }
  const text = typeof value === "string" ? value : "";
  const options = field.kind === "faculty" ? roster.filter((person) => person.role !== "student").map((person) => ({ key: String(person.id), text: person.name })) :
    (field.choices ?? []).map((choice) => ({ key: choice, text: choice }));
  return <label className="block space-y-1.5 text-sm font-medium text-ink"><span>{field.label}</span>
    {field.kind === "select" || field.kind === "faculty" ? <select className={selectStyle} value={text} onChange={(event) => set(event.target.value)}>
      <option value="">Select</option>{options.map(({ key, text: label }) => <option key={key} value={key}>{label}</option>)}
    </select> : field.kind === "textarea" ? <Textarea className={inputStyle} maxLength={field.maxLength ?? 4000} value={text} onChange={(event) => set(event.target.value)} /> :
      <Input className={inputStyle} type={field.kind} maxLength={field.maxLength ?? 4000} value={text} onChange={(event) => set(event.target.value)} />}
  </label>;
}

function MonthlyDiagnosis({ item, mode, rowDetails = false, index, onRemove, onChange }: { item: MonthlyFormRow; mode: NonNullable<PsychiatryPage["monthly"]>; rowDetails?: boolean; index?: number; onRemove?: () => void; onChange: (item: MonthlyFormRow) => void }) {
  const row = item.value;
  const change = (value: PsychiatryDiagnosisRow) => onChange({ ...item, value });
  const additional = row.additionalDiagnosisCodes ?? [];
  const isOtherLocation = Boolean(row.location?.startsWith(psychiatryOtherPrefix));
  const locationSelectValue = isOtherLocation ? "__other__" : (row.location ?? "");
  const otherLocationText = isOtherLocation ? (row.location ?? "").slice(psychiatryOtherPrefix.length) : "";
  const locationCommaError = isOtherLocation && otherLocationText.includes(",");
  return <div className="space-y-4 rounded-2xl border border-line-soft bg-mist/50 p-4 sm:p-5">
    {(index !== undefined || onRemove) && (
      <div className="flex items-center justify-between gap-2 border-b border-line-soft pb-3">
        <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-forest">
          Diagnosis #{(index ?? 0) + 1}
        </h3>
        {onRemove && (
          <Button type="button" variant="ghost" size="sm" className="h-8 text-xs text-soft-ink hover:bg-white hover:text-terracotta" onClick={onRemove}>
            Remove diagnosis
          </Button>
        )}
      </div>
    )}
    <Chapter06DiagnosisPicker code={row.diagnosisCode} onSelect={(diagnosisCode) => change({ ...row, diagnosisCode })} />
    {additional.map((code, idx) => <fieldset key={idx} className="space-y-3 rounded-xl border border-line-soft bg-white p-3.5">
      <legend className="px-1 text-sm font-semibold text-ink">Additional psychiatric diagnosis {idx + 1}</legend>
      <Chapter06DiagnosisPicker code={code} onSelect={(next) => change({
        ...row,
        additionalDiagnosisCodes: additional.map((existing, position) => position === idx ? next : existing),
      })} />
      <Button type="button" variant="ghost" size="sm" className="text-soft-ink hover:bg-mist hover:text-terracotta" onClick={() => change({
        ...row,
        additionalDiagnosisCodes: additional.filter((_, position) => position !== idx),
      })}>Remove diagnosis</Button>
    </fieldset>)}
    <Button type="button" variant="outline" className="border-line-soft bg-white text-forest hover:bg-mist" disabled={additional.length >= psychiatryAdditionalDiagnosisLimit}
      onClick={() => change({ ...row, additionalDiagnosisCodes: [...additional, ""] })}>Add another psychiatric diagnosis</Button>
    <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
      <FormField field={{ key: "medical", label: "Medical diagnosis", kind: "text", maxLength: 500 }} value={row.medical} roster={[]} section="" set={(medical) => change({ ...row, medical: String(medical) })} />
      {mode !== "counts" && <FormField field={{ key: "count", label: "Number", kind: "select", choices: visitCountOptions.slice(1) }} value={String(row.count)} roster={[]} section="" set={(count) => change({ ...row, count: Number(count) })} />}
    </div>
    {mode === "tally" && row.visit && (
      <p className="text-xs font-semibold uppercase tracking-wide text-forest">Fresh / Review: {row.visit}</p>
    )}
    {mode === "counts" ? <>
      <div className="grid grid-cols-2 gap-4">
        <FormField field={{ key: "fresh", label: "Fresh visits", kind: "select", choices: visitCountOptions }} value={String(item.fresh)} roster={[]} section="" set={(count) => onChange({ ...item, fresh: Number(count) })} />
        <FormField field={{ key: "review", label: "Review visits", kind: "select", choices: visitCountOptions }} value={String(item.review)} roster={[]} section="" set={(count) => onChange({ ...item, review: Number(count) })} />
      </div>
      <div className="space-y-2">
        <label className="block space-y-1.5 text-sm font-medium text-ink"><span>Location</span>
          <select className={selectStyle} value={locationSelectValue} onChange={(event) => {
            const next = event.target.value;
            change({ ...row, location: next === "__other__" ? psychiatryOtherPrefix : next });
          }}>
            <option value="">Select</option>
            {PSYCHIATRY_OPD_LOCATIONS.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
            <option value="__other__">Other</option>
          </select>
        </label>
        {isOtherLocation && <div className="space-y-1">
          <Input
            className={inputStyle}
            placeholder="Specify location"
            aria-label="Other location"
            maxLength={psychiatryOtherTextLimit}
            value={otherLocationText}
            onChange={(event) => change({ ...row, location: `${psychiatryOtherPrefix}${event.target.value}` })}
          />
          {locationCommaError && <p role="alert" className="text-xs font-medium text-terracotta">Commas are not allowed.</p>}
        </div>}
      </div>
      <Chips label="Tags" options={SHORT_CASE_TAGS.map((tag) => ({ key: tag, text: tag }))} selected={row.tags} set={(tags) => change({ ...row, tags: tags as PsychiatryDiagnosisRow["tags"] })} allowOther />
    </> : mode === "tally" ? <>
      <Chips label="Tags" options={SHORT_CASE_TAGS.map((tag) => ({ key: tag, text: tag }))} selected={row.tags} set={(tags) => change({ ...row, tags: tags as PsychiatryDiagnosisRow["tags"] })} allowOther />
    </> : <>
      <div className={cn("grid gap-4", row.department === "ICU" && "sm:grid-cols-2")}>
        <FormField field={{ key: "department", label: "Department", kind: "select", choices: SHORT_CASE_REFERRALS }} value={row.department} roster={[]} section="" set={(department) => change({ ...row, department: department as PsychiatryDiagnosisRow["department"], icu: "" })} />
        {row.department === "ICU" && <FormField field={{ key: "icu", label: "Which ICU", kind: "select", choices: PSYCHIATRY_ICUS }} value={row.icu} roster={[]} section="" set={(icu) => change({ ...row, icu: icu as PsychiatryDiagnosisRow["icu"] })} />}
      </div>
    </>}
    {rowDetails && <>
      <Chips label="Tags" options={SHORT_CASE_TAGS.map((tag) => ({ key: tag, text: tag }))} selected={row.tags} set={(tags) => change({ ...row, tags: tags as PsychiatryDiagnosisRow["tags"] })} allowOther />
      <Chips label="What you did" options={SHORT_CASE_ACTIVITIES.map((activity) => ({ key: activity, text: psychiatryActivityLabel(activity) }))} selected={row.activities ?? []} set={(activities) => change({ ...row, activities: activities as PsychiatryDiagnosisRow["activities"] })} allowOther />
      <FormField field={{ key: "outcome", label: "Management / learning outcome", kind: "textarea", maxLength: 1000 }} value={row.outcome ?? ""} roster={[]} section="" set={(outcome) => change({ ...row, outcome: String(outcome) })} />
    </>}
  </div>;
}

function sameChipSet(a: readonly string[] = [], b: readonly string[] = []) {
  return a.length === b.length && b.every((item) => a.includes(item));
}

function sameMonthlyRowKey(a: PsychiatryDiagnosisRow, b: PsychiatryDiagnosisRow, includeLocation: boolean) {
  const aExtra = a.additionalDiagnosisCodes ?? [];
  const bExtra = b.additionalDiagnosisCodes ?? [];
  return a.diagnosisCode === b.diagnosisCode &&
    a.medical === b.medical &&
    aExtra.length === bExtra.length && aExtra.every((code, idx) => bExtra[idx] === code) &&
    sameChipSet(a.tags, b.tags) &&
    sameChipSet(a.activities, b.activities) &&
    (a.outcome ?? "") === (b.outcome ?? "") &&
    (!includeLocation || (a.location ?? "") === (b.location ?? ""));
}

function monthlyRowsForForm(page: PsychiatryPage, entry?: Entry): MonthlyFormRow[] {
  if (!page.monthly || page.monthly === "signoff") return [];
  if (!entry?.diagnosisRows.length) return [{ key: 0, value: blankMonthlyRow(page), fresh: 1, review: 0 }];
  const rows: MonthlyFormRow[] = [];
  entry.diagnosisRows.forEach(({ diagnosis, additionalDiagnoses, ...saved }, key) => {
    const value: PsychiatryDiagnosisRow = {
      ...blankMonthlyRow(page),
      ...saved,
      tags: saved.tags ?? [],
      diagnosisCode: diagnosis.code,
      additionalDiagnosisCodes: additionalDiagnoses?.map((item) => item.code) ?? [],
    };
    if (page.monthly === "tally") {
      rows.push({ key, value, fresh: 0, review: 0 });
      return;
    }
    const countKey = value.visit === "Review" ? "review" : "fresh";
    const match = page.monthly === "counts" && rows.find((row) => row[countKey] === 0 && sameMonthlyRowKey(row.value, value, true));
    if (match) match[countKey] = value.count;
    else rows.push({ key, value, fresh: countKey === "fresh" ? value.count : 0, review: countKey === "review" ? value.count : 0 });
  });
  return rows;
}

function initialValues(page: PsychiatryPage, entry?: Entry): PsychiatryValues {
  const date = localDateValue();
  return Object.fromEntries(page.fields.map((field) => {
    const current = entry?.values[field.key];
    const fallback = field.kind === "chips" ? [] : entry ? "" :
      field.kind === "date" ? date : field.kind === "month" ? date.slice(0, 7) :
      (field.kind === "select" || field.kind === "radio") ? ((field.key === "unit" || field.legacyOptional) ? "" : field.choices?.[0] ?? "") : "";
    const value = field.kind === "attendees"
      ? (field.key === "facultyAttendees"
        ? (entry?.facultyAttendeeIds ?? [])
        : field.key === "coPresenters"
          ? (entry?.coPresenterIds ?? [])
          : field.key === "facultyCoPresenters"
            ? (entry?.facultyCoPresenterIds ?? [])
            : (entry?.pgAttendeeIds ?? entry?.attendeeIds ?? [])).map(String)
      : field.kind === "faculty" ? String((page.unitChief ? entry?.consultantId : undefined) ?? entry?.reviewerId ?? "") :
        current && typeof current === "object" && !Array.isArray(current) ? current.code : current ?? fallback;
    return [field.key, value];
  }));
}

function EntryForm({ section, page, entry, existing = [], onSaved }: { section: string; page: PsychiatryPage; entry?: Entry; existing?: Entry[]; onSaved: () => void }) {
  const user = useCurrentUser();
  const [values, setValues] = useState(() => initialValues(page, entry));
  const [shownDiagnosisFields, setShownDiagnosisFields] = useState(() => longCaseAdditionalDiagnosisFields
    .filter(({ key }) => values[key]).map(({ key }) => key));
  const canAddDiagnosis = page.fields.some((item) => item.key === "additionalDiagnosis1");
  const nextDiagnosisField = canAddDiagnosis ? longCaseAdditionalDiagnosisFields.find(({ key }) => !shownDiagnosisFields.includes(key)) : undefined;
  const [rows, setRows] = useState(() => monthlyRowsForForm(page, entry));
  const nextRow = useRef(entry?.diagnosisRows.length || rows.length);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const existingMonth = page.monthly && existing.find((row) => row.id !== entry?.id && row.month === values.month);
  const needsRoster = page.fields.some(({ kind }) => kind === "faculty" || kind === "attendees");
  const rosterController = useRef<AbortController | null>(null);
  const loadRoster = useCallback(async () => {
    if (!needsRoster) return;
    rosterController.current?.abort();
    const controller = new AbortController();
    rosterController.current = controller;
    setError("");
    try {
      const result = await apiGet<Roster>(`${endpoint}/roster`, { signal: controller.signal });
      if (!controller.signal.aborted) setRoster(result);
    } catch {
      if (!controller.signal.aborted) setError("Unable to load your department roster.");
    }
  }, [needsRoster]);
  useEffect(() => {
    void loadRoster();
    return () => rosterController.current?.abort();
  }, [loadRoster]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || existingMonth || (needsRoster && !roster)) return;
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const draft = button?.getAttribute("value") === "draft";
    if (rows.some(({ value }) => !resolvePsychiatryDiagnosis(value.diagnosisCode) || (value.additionalDiagnosisCodes ?? []).some((code) => !resolvePsychiatryDiagnosis(code)))) {
      setError("Choose or enter a psychiatric diagnosis for each row.");
      return;
    }
    if (!draft) {
      const isRequired = (field: PsychiatryField) => !field.optional && (!field.legacyOptional || !entry || Boolean(entry.values[field.key]));
      const missing = page.fields.find((field) => isRequired(field) && psychiatryFieldVisible(field, values) && (values[field.key] === undefined || values[field.key] === ""));
      if (missing) {
        setError(`${missing.label} is required.`);
        return;
      }
    }
    if (page.monthly === "counts" && rows.some(({ fresh, review }) => fresh + review < 1)) {
      setError("Enter at least one Fresh or Review visit for each diagnosis.");
      return;
    }
    if (page.monthly === "counts" && rows.some(({ value }) => value.location?.trim() && !normalizePsychiatryOpdLocation(value.location))) {
      setError("Select or enter a valid location for each OPD row.");
      return;
    }
    const storedRows = rows.flatMap(({ value, fresh, review }): PsychiatryDiagnosisRow[] => {
      const { location, activities, outcome, ...base } = value;
      const detailFields: Pick<PsychiatryDiagnosisRow, "activities" | "outcome"> = page.rowDetails ? {
        ...(activities?.length ? { activities } : {}),
        ...(outcome?.trim() ? { outcome: outcome.trim() } : {}),
      } : {};
      if (page.monthly === "counts") {
        const rowValue = { ...base, ...detailFields, ...(location?.trim() ? { location: location.trim() } : {}) };
        return [
          ...(fresh > 0 ? [{ ...rowValue, count: fresh, visit: "Fresh" as const }] : []),
          ...(review > 0 ? [{ ...rowValue, count: review, visit: "Review" as const }] : []),
        ];
      }
      if (page.monthly === "tally") {
        const { visit, ...rest } = base;
        return [{ ...rest, ...detailFields, ...(visit ? { visit } : {}) }];
      }
      return [{ ...base, ...detailFields }];
    });
    if (storedRows.length > 50) { setError("A monthly log can contain at most 50 Fresh and Review entries in total."); return; }
    setError("");
    setBusy(true);
    try {
      const draftValues = { ...values };
      for (const field of page.fields) {
        if (!psychiatryFieldVisible(field, values)) {
          delete draftValues[field.key];
          continue;
        }
        const { key, kind, optional, legacyOptional } = field;
        const value = draftValues[key];
        if (kind === "diagnosis" && typeof value === "string" && value.trim() === "text:" && (draft || optional)) draftValues[key] = "";
        if (legacyOptional && value === "") delete draftValues[key];
      }
      const payload = { values: draftValues, rows: storedRows, draft, ...(entry ? { revision: entry.revision } : {}) };
      const url = `${endpoint}/entries/${section}`;
      if (entry) await apiPatch(`${url}/${entry.id}`, payload);
      else await apiPost(url, payload);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to save this entry.");
    } finally {
      setBusy(false);
    }
  }

  return <><Heading title={entry ? `Edit ${page.add.replace(/^Add /, "")}` : page.add} help="New entry" action={<Button variant="outline" className="border-line-soft text-forest hover:bg-mist" asChild><Link href={entryLink(parentSection(section))}>Cancel</Link></Button>} />
    {entry?.status === "verified" && <p role="status" className="mb-4 max-w-3xl rounded-xl border border-ochre-border bg-ochre-soft p-3.5 text-sm text-ink">Editing a verified entry sends it back for verification.</p>}
    <form className={cn(box, "max-w-3xl space-y-5 sm:p-6")} onSubmit={save}>
      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-terracotta-border bg-terracotta-soft p-3.5 text-sm text-terracotta"><span>{error}</span>{needsRoster && !roster && <Button type="button" variant="outline" size="sm" onClick={() => void loadRoster()}>Retry</Button>}</div>}
      {existingMonth && <p role="status" className="rounded-xl border border-ochre-border bg-ochre-soft p-3.5 text-sm text-ink">A log already exists for this month. <Link className="font-semibold text-forest underline" href={monthlyEntryLink(existingMonth)}>{existingMonth.status === "verified" ? (canEditEntry(existingMonth, page) ? "Edit signed month" : "View signed month") : "Open existing month"}</Link></p>}
      {entry?.reviewNote && <p className="rounded-xl border border-ochre-border bg-ochre-soft p-3.5 text-sm text-ink">{entry.reviewNote}</p>}
      {section === "long" && entry && !entry.values.month && (entry.values.admittedAt || entry.values.dischargedAt) && (
        <dl className="grid gap-3 rounded-xl border border-line-soft bg-mist/50 p-3.5 sm:grid-cols-2">
          {entry.values.admittedAt && <div><dt className="text-[11px] font-bold uppercase tracking-wide text-helper">Date of admission</dt><dd className="mt-0.5 text-sm text-ink">{display(entry.values.admittedAt)}</dd></div>}
          {entry.values.dischargedAt && <div><dt className="text-[11px] font-bold uppercase tracking-wide text-helper">Date of discharge</dt><dd className="mt-0.5 text-sm text-ink">{display(entry.values.dischargedAt)}</dd></div>}
        </dl>
      )}
      {section === "a_cp" && entry && !entry.values.diagnosis && entry.values.topic && (
        <dl className="rounded-xl border border-line-soft bg-mist/50 p-3.5">
          <div><dt className="text-[11px] font-bold uppercase tracking-wide text-helper">Topic</dt><dd className="mt-0.5 text-sm text-ink">{display(entry.values.topic)}</dd></div>
        </dl>
      )}
      {entry && !page.fields.some((item) => item.key === "date") && !entry.values.month && entry.values.date && (
        <dl className="rounded-xl border border-line-soft bg-mist/50 p-3.5">
          <div><dt className="text-[11px] font-bold uppercase tracking-wide text-helper">Date</dt><dd className="mt-0.5 text-sm text-ink">{display(entry.values.date)}</dd></div>
        </dl>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {page.fields.filter((field) => psychiatryFieldVisible(field, values)).map((field) => {
          const additional = field.kind === "diagnosis" && field.optional;
          if (additional && !shownDiagnosisFields.includes(field.key)) return null;
          const isCompact = compactFieldKeys.has(field.key);
          const input = <FormField field={field} value={values[field.key]} roster={roster ?? []} section={section} currentUserId={user?.id}
            set={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />;
          return additional ? <fieldset key={field.key} className="space-y-3 rounded-xl border border-line-soft bg-mist/40 p-4 sm:col-span-2"><legend className="px-1 text-sm font-semibold text-ink">{field.label}</legend>
            {input}
            <Button type="button" variant="ghost" size="sm" className="text-soft-ink hover:bg-white hover:text-terracotta" onClick={() => {
              setShownDiagnosisFields((current) => current.filter((key) => key !== field.key));
              setValues((current) => ({ ...current, [field.key]: "" }));
            }}>Remove diagnosis</Button>
          </fieldset> : <div key={field.key} className={cn(!isCompact && "sm:col-span-2")}>{input}
            {canAddDiagnosis && field.key === "diagnosis" && nextDiagnosisField &&
              <Button type="button" variant="outline" className="mt-3 border-line-soft text-forest hover:bg-mist" onClick={() => setShownDiagnosisFields((current) => [...current, nextDiagnosisField.key])}>Add another psychiatric diagnosis</Button>}
          </div>;
        })}
      </div>
      {page.monthly && page.monthly !== "signoff" && <div className="space-y-4 border-t border-line-soft pt-5">
        {rows.map((item, index) => (
          <MonthlyDiagnosis
            key={item.key}
            index={index}
            item={item}
            mode={page.monthly!}
            rowDetails={Boolean(page.rowDetails)}
            onRemove={rows.length > 1 ? () => setRows((current) => current.filter((row) => row.key !== item.key)) : undefined}
            onChange={(next) => setRows((current) => current.map((row) => row.key === item.key ? next : row))}
          />
        ))}
        <Button type="button" variant="outline" className="border-line-soft text-forest hover:bg-mist" disabled={rows.length >= 50} onClick={() => { const key = nextRow.current++; setRows((current) => [...current, { key, value: blankMonthlyRow(page), fresh: 1, review: 0 }]); }}>Add another diagnosis</Button>
      </div>}
      <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">{page.draft && entry?.status !== "verified" && <Button type="submit" value="draft" variant="outline" className="border-line-soft text-forest hover:bg-mist" disabled={busy || Boolean(existingMonth) || (needsRoster && !roster)}>Save draft</Button>}
        <Button type="submit" className="bg-forest text-white hover:bg-deep" disabled={busy || Boolean(existingMonth) || (needsRoster && !roster)}>{busy ? "Saving…" : "Save"}</Button></div>
    </form>
  </>;
}

function hodReviewerLabel(entry: Pick<Entry, "status" | "reviewerRole">) {
  if (entry.status !== "verified") return "To be verified by";
  return entry.reviewerRole === "hod" ? "Verified by the Head of Department" : "Verified by";
}

function unitChiefReviewerLabel(entry: Pick<Entry, "status">) {
  return entry.status === "verified" ? "Verified by unit chief" : "To be verified by unit chief";
}

function formatShortCaseChips(raw?: string) {
  return raw ? raw.split(",").map((item) => psychiatryActivityLabel(item.trim())).filter(Boolean).join(", ") : "";
}

function EntryDetails({ entry, page, inReview = false }: { entry: Entry; page: PsychiatryPage; inReview?: boolean }) {
  const map = entryRow(entry, page);
  const canEdit = canEditEntry(entry, page);
  const previousVerifiedSummary = [
    entry.previousVerifiedByName,
    entry.previousVerifiedAt && Number.isFinite(Date.parse(entry.previousVerifiedAt))
      ? new Date(entry.previousVerifiedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
      : undefined,
  ].filter(Boolean).join(" · ");
  return <><Heading title={psychiatrySessionTitle(entry.values) ?? page.title}
    action={inReview ? undefined : <div className="flex gap-2"><Button variant="outline" className="border-line-soft text-forest hover:bg-mist" asChild><Link href={entryLink(parentSection(entry.section))}>Back</Link></Button>
      {canEdit && <Button className="bg-forest text-white hover:bg-deep" asChild><Link href={`${entryLink(entry.section)}/${entry.id}/edit`}>{entry.status === "rejected" ? "Revise" : "Edit"}</Link></Button>}</div>} />
    <article className={cn(box, "max-w-3xl space-y-5 sm:p-6")}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft pb-3">
        {entry.residentName ? <p className="font-display text-base font-semibold text-ink">{entry.coPresenter ? `Presented by ${entry.residentName}` : entry.residentName}</p> : <span />}
        <Flag status={entry.status} monthly={Boolean(page.monthly)} shared={page.shared} />
      </div>
      <dl className="grid gap-3 rounded-xl border border-line-soft bg-mist/50 p-4 sm:grid-cols-2">
        {page.fields.map(({ key, label }) => {
          const value = key === "reviewerId" ? (entry.consultantName ?? entry.reviewerName)
            : key === "facultyAttendees" ? entry.facultyAttendeeNames
            : key === "coPresenters" ? entry.coPresenterNames
            : key === "facultyCoPresenters" ? entry.facultyCoPresenterNames
            : key === "attendees" ? (["comm", "a_cme"].includes(entry.section) ? entry.attendeeNames : entry.pgAttendeeNames)
            : map[key as keyof typeof map];
          const hasValue = Array.isArray(value) ? value.length > 0 : Boolean(value);
          return hasValue ? <div key={key} className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(value)}</dd></div> : null;
        })}
        {page.reviewer === "hod" && entry.reviewerName && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">
            {hodReviewerLabel(entry)}
          </dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(entry.reviewerName)}</dd></div>
        )}
        {entry.consultantName && entry.reviewerName && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">
            {unitChiefReviewerLabel(entry)}
          </dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(entry.reviewerName)}</dd></div>
        )}
        {previousVerifiedSummary && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Previously verified</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{previousVerifiedSummary}</dd></div>
        )}
        {entry.own === false && entry.pgAttendeeNames === undefined && entry.attendeeNames && entry.attendeeNames.length > 0 && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Attended by</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(entry.attendeeNames)}</dd></div>
        )}
        {entry.section === "a_cp" && !entry.values.diagnosis && entry.values.topic && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Diagnosis</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(entry.values.topic)}</dd></div>
        )}
        {entry.section === "long" && !entry.values.month && entry.values.admittedAt && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Date of admission</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(entry.values.admittedAt)}</dd></div>
        )}
        {entry.section === "long" && !entry.values.month && entry.values.dischargedAt && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Date of discharge</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(entry.values.dischargedAt)}</dd></div>
        )}
        {!page.fields.some((item) => item.key === "date") && !entry.values.month && entry.values.date && (
          <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Date</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{display(entry.values.date)}</dd></div>
        )}
      </dl>
      {entry.reviewNote && (
        <div className={cn("rounded-xl border p-3.5 text-sm text-ink", entry.status === "rejected" ? "border-terracotta-border bg-terracotta-soft" : "border-ochre-border bg-ochre-soft")}>
          <p className={cn("text-[11px] font-bold uppercase tracking-[0.1em]", entry.status === "rejected" ? "text-terracotta" : "text-ochre")}>Reviewer comments</p>
          <p className="mt-1 whitespace-pre-wrap">{entry.reviewNote}</p>
        </div>
      )}
      {entry.diagnosisRows?.length > 0 && <Table columns={page.columns} rows={formatMonthlyTableRows(entry.diagnosisRows)} />}
    </article>
  </>;
}

function DepartmentSession({ section, id, page }: { section: string; id: number; page: PsychiatryPage }) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<Entry>(`${endpoint}/sessions/${section}/${id}`, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setEntry(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [id, section]);
  if (error) return <p role="alert" className="text-sm text-terracotta">This session is unavailable. <Link className="font-semibold text-forest underline" href={entryLink(section)}>Back</Link></p>;
  return entry ? <EntryDetails entry={entry} page={page} /> : <p role="status" className="text-sm text-helper">Loading session…</p>;
}

type ProgressSectionRow = {
  key: string;
  label: string;
  shortLabel: string;
  href: string;
  verified: number;
  pending: number;
  draft: number;
  pendingAndDraft: number;
  returned: number;
  total: number;
  volumeNote?: string;
};

type ResidentProgressSummary = {
  totals: {
    verified: number;
    pending: number;
    returned: number;
    draft: number;
    total: number;
  };
  sections: ProgressSectionRow[];
};

function countEntryStatuses(statuses: string[]) {
  let verified = 0;
  let pending = 0;
  let returned = 0;
  let draft = 0;
  for (const status of statuses) {
    if (status === "verified" || status === "recorded") verified += 1;
    else if (status === "pending") pending += 1;
    else if (status === "rejected") returned += 1;
    else if (status === "draft") draft += 1;
  }
  return {
    verified,
    pending,
    returned,
    draft,
    pendingAndDraft: pending + draft,
    total: verified + pending + returned + draft,
  };
}

function sumDiagnosisRowCounts(entries: Entry[]) {
  return entries.reduce(
    (sum, entry) => sum + entry.diagnosisRows.reduce((rowSum, row) => rowSum + (row.count ?? 0), 0),
    0,
  );
}

function summarizeResidentProgress(records: Entry[], shortCases: ResidentData["caseLogs"]): ResidentProgressSummary {
  // Resident's own and co-presented rows count toward progress.
  const ownRecords = records.filter((row) => row.own || row.coPresenter);
  const attendedAcademics = records.filter((row) => !row.own && !row.coPresenter && row.section.startsWith("a_")).length;

  const sectionSpecs: Array<{
    key: string;
    label: string;
    shortLabel: string;
    href: string;
    statuses: string[];
    volumeNote?: string;
  }> = [
    {
      key: "short-cases",
      label: "Short cases",
      shortLabel: "Short",
      href: SHORT_CASES_PATH,
      statuses: shortCases.map((row) => row.status),
    },
    {
      key: "long",
      label: "Long cases",
      shortLabel: "Long",
      href: entryLink("long"),
      statuses: ownRecords.filter((row) => row.section === "long").map((row) => row.status),
    },
    ...([
      ["opd", "OPD log", "OPD"],
      ["ward", "Ward log", "Ward"],
      ["cl", "Consultation liaison", "C-L"],
      ["emer", "Emergencies", "Emerg"],
    ] as const).map(([key, label, shortLabel]) => {
      const matching = ownRecords.filter((row) => row.section === key);
      const caseCount = sumDiagnosisRowCounts(matching);
      return {
        key,
        label,
        shortLabel,
        href: entryLink(key),
        statuses: matching.map((row) => row.status),
        volumeNote: caseCount > 0 ? `${caseCount} ${caseCount === 1 ? "case" : "cases"}` : undefined,
      };
    }),
    {
      key: "psy",
      label: "Clinical psychology",
      shortLabel: "Psych",
      href: entryLink("psy"),
      statuses: ownRecords.filter((row) => row.section.startsWith("psy-")).map((row) => row.status),
    },
    {
      key: "proc",
      label: "Procedures",
      shortLabel: "Proc",
      href: entryLink("proc"),
      statuses: ownRecords.filter((row) => row.section === "proc").map((row) => row.status),
    },
    {
      key: "academics",
      label: "Academics",
      shortLabel: "Acad",
      href: entryLink("a_cp"),
      statuses: ownRecords.filter((row) => row.section.startsWith("a_")).map((row) => row.status),
      volumeNote: attendedAcademics > 0 ? `${attendedAcademics} attended` : undefined,
    },
    {
      key: "outreach-research",
      label: "Outreach & research",
      shortLabel: "Other",
      href: entryLink("comm"),
      statuses: ownRecords
        .filter((row) => ["comm", "thesis", "research", "ach", "rem"].includes(row.section))
        .map((row) => row.status),
    },
  ];

  const sections: ProgressSectionRow[] = sectionSpecs.map((spec) => {
    const counts = countEntryStatuses(spec.statuses);
    return {
      key: spec.key,
      label: spec.label,
      shortLabel: spec.shortLabel,
      href: spec.href,
      verified: counts.verified,
      pending: counts.pending,
      draft: counts.draft,
      pendingAndDraft: counts.pendingAndDraft,
      returned: counts.returned,
      total: counts.total,
      ...(spec.volumeNote ? { volumeNote: spec.volumeNote } : {}),
    };
  });

  const totals = countEntryStatuses([
    ...ownRecords.map((row) => row.status),
    ...shortCases.map((row) => row.status),
  ]);

  return {
    totals: {
      verified: totals.verified,
      pending: totals.pending,
      returned: totals.returned,
      draft: totals.draft,
      total: totals.total,
    },
    sections,
  };
}

function HomePage({ data, records }: { data: ResidentData; records: Entry[] }) {
  const user = useCurrentUser();
  const { config, department } = useDepartment();
  const short = data.caseLogs.filter(isPsychiatryShortCase);
  const progress = summarizeResidentProgress(records, short);
  const statusItems = [
    { name: "Verified / Signed", value: progress.totals.verified, color: "var(--gothos-forest)" },
    { name: "Pending review", value: progress.totals.pending, color: "var(--tone-amber)" },
    { name: "Returned", value: progress.totals.returned, color: "var(--tone-terracotta)" },
    { name: "Drafts", value: progress.totals.draft, color: "var(--gothos-line)" },
  ];
  const pieSegments = statusItems.filter((item) => item.value > 0);
  const returned = records.filter((row) => row.own && row.status === "rejected");
  const returnedShort = short.filter((row) => row.status === "rejected");
  const returnedCount = returned.length + returnedShort.length;
  const returnedHref = returned.length ? `${entryLink(returned[0].section)}/${returned[0].id}` : returnedShort.length ? `${SHORT_CASES_PATH}/${returnedShort[0].id}/edit` : SHORT_CASES_PATH;
  const academics = records.filter((row) => ["recorded", "verified"].includes(row.status) && psychiatryPresentedByMe(row));
  const added = records.filter((row) => !row.own && !row.coPresenter && row.section.startsWith("a_"));
  return <div className="space-y-6">
    {returnedCount > 0 && (
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-terracotta-border bg-terracotta-soft p-4 text-ink shadow-sm sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-terracotta text-white">
            <RotateCcw className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-sm font-bold text-terracotta">{returnedCount} {returnedCount === 1 ? "entry" : "entries"} returned for revision</p>
            <p className="text-xs text-soft-ink">Review the consultant’s remarks and resubmit.</p>
          </div>
        </div>
        <Button variant="outline" size="sm" className="shrink-0 border-terracotta-border bg-white text-xs font-semibold text-terracotta hover:bg-terracotta-soft" asChild>
          <Link href={returnedHref}>Review &amp; resubmit <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" /></Link>
        </Button>
      </div>
    )}
    <section className="surface-panel overflow-hidden rounded-[22px]">
      <div className="h-1.5 hero-rule" />
      <div className="grid items-stretch gap-5 p-4 sm:p-6 md:grid-cols-[1.2fr_1fr] md:gap-6">
        <div className="flex flex-col justify-center rounded-[20px] border border-line-soft bg-sage p-5 text-ink sm:p-6">
          <p className="page-eyebrow">{department.name}</p>
          <h1 className="mt-2 font-display text-2xl font-semibold leading-tight tracking-tight text-ink sm:text-3xl">Welcome back, {user?.name}</h1>
          <p className="mt-2 text-sm leading-6 text-soft-ink">Your clinical cases, academic sessions, and verification status are summarised here.</p>
        </div>
        <div className="min-w-0 overflow-hidden rounded-[20px] border border-line-soft bg-white layer-1">
          <dl className="grid h-full grid-cols-2 gap-px bg-sage">
            {[
              ["Registration", data.profile.registrationNumber],
              ["Batch", data.profile.joiningYear],
              ["Guide", data.profile.mentorName],
              ["Joined", formatLogbookDate(data.profile.dateOfJoining?.slice(0, 10))],
            ].map(([label, value]) => (
              <div key={label} className="bg-white p-3.5 sm:p-4">
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-helper">{label}</dt>
                <dd className="mt-1 break-words text-sm font-semibold text-ink">{value || "—"}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
    <div className="hidden gap-3 md:grid md:grid-cols-3">
      {[["Add short case", SHORT_CASES_PATH], ["Add long case", entryLink("long")], ["Add C-L month", entryLink("cl")]].map(([title, href]) => (
        <Link key={href} href={`${href}/new`} className="surface-interactive hover-elevate flex items-center gap-3 rounded-2xl border border-line-soft bg-white p-4 text-ink shadow-[0_8px_24px_color-mix(in_srgb,var(--gothos-forest)_4%,transparent)] hover:border-forest/40">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mist text-forest">
            <ClipboardList className="size-5" aria-hidden="true" />
          </span>
          <span className="flex-1 text-sm font-semibold text-ink">{title}</span>
          <ChevronRight className="size-4 text-helper" aria-hidden="true" />
        </Link>
      ))}
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {[
        ["Long cases", records.filter((row) => row.section === "long" && row.own && row.status !== "draft" && row.status !== "rejected").length, null],
        ["Short cases", short.filter((row) => row.status !== "rejected").length, config?.requiredCases],
        ["Academics presented", academics.length, config?.requiredAcademic],
      ].map(([title, count, target]) => {
        const hasTarget = typeof target === "number" && target > 0;
        const percent = hasTarget ? Math.min(100, Math.max(0, Math.round((Number(count) / target) * 100))) : 0;
        return (
          <section className={cn(box, "flex flex-col justify-between p-4 sm:p-5")} key={String(title)}>
            <div>
              <p className="metric-label">{title}</p>
              <p className="metric-value mt-2">{count}</p>
            </div>
            {hasTarget && (
              <div className="mt-4 space-y-1.5">
                <Progress value={percent} aria-label={`${title} progress`} />
                <p className="text-xs text-helper">{count} of {target}</p>
              </div>
            )}
          </section>
        );
      })}
    </div>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[0.9fr_1.3fr]">
      <section className={cn(box, "flex flex-col justify-between gap-4")}>
        <div>
          <h2 className="font-display text-lg font-semibold text-ink">Verification overview</h2>
          <p className="mt-0.5 text-xs text-helper">Status across entries you submitted or saved</p>
        </div>
        {progress.totals.total === 0 ? (
          <div className="flex min-h-48 items-center justify-center rounded-xl border border-dashed border-line-soft bg-mist/35 p-6 text-center">
            <p className="text-sm text-helper">Log your first entry to see activity breakdown.</p>
          </div>
        ) : (
          <div
            className="relative h-48 w-full min-w-0"
            role="img"
            aria-label={`Verification overview: ${progress.totals.total} total entries, ${progress.totals.verified} verified, ${progress.totals.pending} pending, ${progress.totals.returned} returned, ${progress.totals.draft} drafts`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieSegments}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={70}
                  paddingAngle={2}
                  stroke="none"
                >
                  {pieSegments.map((segment) => (
                    <Cell key={segment.name} fill={segment.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    borderRadius: "0.75rem",
                    border: "1px solid var(--gothos-line-soft)",
                    backgroundColor: "var(--gothos-white)",
                    fontSize: "0.75rem",
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-display text-2xl font-bold leading-none tabular-nums text-ink">{progress.totals.total}</span>
              <span className="mt-1 text-[11px] font-medium text-helper">{progress.totals.verified} verified</span>
            </div>
          </div>
        )}
        <dl className="grid grid-cols-2 gap-2.5">
          {statusItems.map((item) => (
            <div key={item.name} className="flex items-center justify-between gap-2 rounded-xl border border-line-soft bg-mist/35 px-3 py-2">
              <dt className="flex min-w-0 items-center gap-2 text-xs font-medium text-soft-ink">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
                <span className="truncate">{item.name}</span>
              </dt>
              <dd className="text-sm font-bold tabular-nums text-ink">{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className={cn(box, "flex flex-col justify-between gap-4")}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">What you have logged</h2>
            <p className="mt-0.5 text-xs text-helper">Verified vs unverified entries across every Psychiatry area</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-soft-ink">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ backgroundColor: "var(--gothos-forest)" }} aria-hidden="true" />
              Verified / Signed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ backgroundColor: "var(--tone-amber)" }} aria-hidden="true" />
              Pending / Draft
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ backgroundColor: "var(--tone-terracotta)" }} aria-hidden="true" />
              Returned
            </span>
          </div>
        </div>
        {progress.totals.total === 0 ? (
          <div className="flex min-h-60 items-center justify-center rounded-xl border border-dashed border-line-soft bg-mist/35 p-6 text-center">
            <p className="text-sm text-helper">Log your first entry to see activity breakdown.</p>
          </div>
        ) : (
          <div className="h-60 w-full min-w-0" role="img" aria-label="Logged entries by Psychiatry area and verification status">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={progress.sections} margin={{ top: 8, right: 8, left: -8, bottom: 4 }}>
                <XAxis
                  dataKey="shortLabel"
                  interval={0}
                  height={56}
                  angle={-32}
                  textAnchor="end"
                  tickMargin={6}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: "var(--gothos-muted)" }}
                />
                <YAxis
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  width={32}
                  tick={{ fontSize: 11, fill: "var(--gothos-muted)" }}
                />
                <Tooltip
                  cursor={{ fill: "var(--gothos-mist)" }}
                  contentStyle={{
                    borderRadius: "0.75rem",
                    border: "1px solid var(--gothos-line-soft)",
                    backgroundColor: "var(--gothos-white)",
                    fontSize: "0.75rem",
                  }}
                  labelFormatter={(label, payload) => (payload?.[0]?.payload as { label?: string } | undefined)?.label ?? String(label)}
                />
                <Bar dataKey="verified" name="Verified / Signed" stackId="entries" fill="var(--gothos-forest)" radius={[0, 0, 0, 0]} />
                <Bar dataKey="pendingAndDraft" name="Pending / Draft" stackId="entries" fill="var(--tone-amber)" radius={[0, 0, 0, 0]} />
                <Bar dataKey="returned" name="Returned" stackId="entries" fill="var(--tone-terracotta)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </div>
    <section className="space-y-3">
      <div>
        <h2 className="font-display text-lg font-semibold text-ink">Everything you have logged</h2>
        <p className="mt-0.5 text-xs text-helper">Section-by-section summary of verified, pending, and returned entries</p>
      </div>
      <div className="overflow-hidden rounded-2xl border border-line-soft bg-white shadow-[0_8px_24px_color-mix(in_srgb,var(--gothos-forest)_4%,transparent)]">
        <div className="space-y-3 p-3 md:hidden">
          {progress.sections.map((row) => (
            <article key={row.key} className="rounded-xl border border-line-soft bg-mist/25 p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-ink">{row.label}</h3>
                  <p className="mt-0.5 text-xs text-helper">
                    <span className="tabular-nums font-medium text-soft-ink">{row.total} logged</span>
                    {row.volumeNote && ` · ${row.volumeNote}`}
                  </p>
                </div>
                <Link
                  href={row.href}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line-soft bg-white px-2.5 py-1 text-xs font-semibold text-forest transition-colors hover:bg-mist"
                >
                  Open <ChevronRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums", row.verified > 0 ? statusBadgeClasses("verified") : "border-line-soft bg-white text-helper")}>
                  Verified {row.verified}
                </span>
                <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums", row.pendingAndDraft > 0 ? statusBadgeClasses("pending") : "border-line-soft bg-white text-helper")}>
                  Pending {row.pendingAndDraft}
                </span>
                <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums", row.returned > 0 ? statusBadgeClasses("rejected") : "border-line-soft bg-white text-helper")}>
                  Returned {row.returned}
                </span>
              </div>
            </article>
          ))}
        </div>
        <table className="hidden w-full text-left text-sm md:table">
          <thead className="bg-mist/80 text-[11px] font-bold uppercase tracking-[0.1em] text-forest">
            <tr>
              <th scope="col" className="px-4 py-3">Area</th>
              <th scope="col" className="px-4 py-3">Logged</th>
              <th scope="col" className="px-4 py-3">Verified / Signed</th>
              <th scope="col" className="px-4 py-3">Pending / Draft</th>
              <th scope="col" className="px-4 py-3">Returned</th>
              <th scope="col" className="px-4 py-3 text-right">Open</th>
            </tr>
          </thead>
          <tbody>
            {progress.sections.map((row) => (
              <tr key={row.key} className="border-t border-line-soft/70 transition-colors hover:bg-mist/40">
                <td className="px-4 py-3 font-medium text-ink">
                  <span>{row.label}</span>
                  {row.volumeNote && <span className="ml-2 text-xs font-normal text-helper">({row.volumeNote})</span>}
                </td>
                <td className="px-4 py-3 font-semibold tabular-nums text-ink">{row.total}</td>
                <td className="px-4 py-3">
                  {row.verified > 0 ? (
                    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums", statusBadgeClasses("verified"))}>{row.verified}</span>
                  ) : (
                    <span className="tabular-nums text-helper">0</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  {row.pendingAndDraft > 0 ? (
                    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums", statusBadgeClasses("pending"))}>{row.pendingAndDraft}</span>
                  ) : (
                    <span className="tabular-nums text-helper">0</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  {row.returned > 0 ? (
                    <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums", statusBadgeClasses("rejected"))}>{row.returned}</span>
                  ) : (
                    <span className="tabular-nums text-helper">0</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <Link href={row.href} className="inline-flex items-center gap-1 text-sm font-semibold text-forest hover:underline">
                    Open <ChevronRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold text-ink">Added to your logbook by others</h2>
      <Table columns={[["date", "Date"], ["topic", "Session"], ["status", "Status"]]} rows={added.map((row) => ({ ...row.values, ...(psychiatrySessionTitle(row.values) ? { topic: psychiatrySessionTitle(row.values) } : {}), id: row.id, status: row.status, shared: true }))} />
    </section>
  </div>;
}

function Summary({ data, records, studentId }: { data: ResidentData; records: Entry[]; studentId: number }) {
  const user = useCurrentUser();
  const { department, postings } = useDepartment();
  const [postingRows, setPostingRows] = useState<ReportPosting[] | null>(null);
  const [postingError, setPostingError] = useState(false);
  const [thesis, setThesis] = useState<Thesis | null>(null);
  const [thesisState, setThesisState] = useState<"loading" | "loaded" | "error">("loading");
  const [summaryTab, setSummaryTab] = useState<"all" | "short-cases" | "sections" | "postings">("all");
  useEffect(() => {
    const controller = new AbortController();
    apiGet<{ data: Thesis | null }>(`/api/students/${studentId}/thesis`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) { setThesis(result.data); setThesisState("loaded"); } })
      .catch(() => { if (!controller.signal.aborted) setThesisState("error"); });
    apiGet<{ data: ReportPosting[] }>(`/api/students/${studentId}/postings`, { signal: controller.signal })
      .then(({ data: rows }) => { if (!controller.signal.aborted) setPostingRows(rows); })
      .catch(() => { if (!controller.signal.aborted) setPostingError(true); });
    return () => controller.abort();
  }, [studentId]);
  const valid = records.filter((row) => row.status !== "draft" && row.status !== "rejected");
  const shortCases = data.caseLogs.filter((entry) => isPsychiatryShortCase(entry) && entry.status !== "rejected" && entry.status !== "draft");
  const count = (section: string) => valid.filter((entry) => entry.section === section).length;
  const presented = (section: string) => valid.filter((entry) => entry.section === section && psychiatryPresentedByMe(entry)).length;
  const total = (section: string) => valid.filter((row) => row.section === section).flatMap((row) => row.diagnosisRows).reduce((sum, row) => sum + (row.count ?? 0), 0);
  const lines: Array<[string, number | string]> = [
    ["OPD cases (fresh + review)", total("opd")], ["Ward cases", total("ward")], ["Long cases", count("long")],
    ["Short cases", shortCases.length],
    ["Case presentations presented", presented("a_cp")], ["Lectures / seminars presented", presented("a_sem")], ["Journal clubs presented", presented("a_jc")],
    ["Academic sessions attended", valid.filter((row) => !row.own && !row.coPresenter && ["a_cp", "a_sem", "a_jc", "a_ug", "a_intern"].includes(row.section)).length],
    ["Consultation liaison psychiatry cases attended", total("cl")], ["Psychiatric emergencies managed", total("emer")], ["Procedures attended / done", count("proc")],
    ["Teaching sessions conducted (UG)", presented("a_ug")], ["Training sessions conducted (interns)", valid.filter((entry) => entry.section === "a_intern" && entry.own).length],
    ["Clinical psychology interventions / assessments", `${count("psy-intervention")} / ${count("psy-assessment")}`],
    ["Community outreach programmes", count("comm")], ["CME / conferences / workshops attended", count("a_cme")],
    ["Paper / poster presentations", valid.filter((row) => row.section === "a_cme" && psychiatryPresentedByMe(row)).length],
    ["Thesis", thesisState === "error" ? "Unable to load thesis" : thesisState === "loading" ? "Loading…" : thesis ? thesis.finalSubmissionStatus === "approved" ? "Final submission approved" : thesis.midTermStatus === "approved" ? "Mid-term approved" : thesis.iecClearanceDate ? "IEC clearance recorded" : `Protocol ${thesis.protocolStatus}` : "—"],
    ["Other achievements", count("ach")],
  ];
  const metricGroups: Array<{ title: string; items: Array<[string, number | string]>; span?: boolean }> = [
    { title: "Clinical volume", items: [lines[0], lines[1], lines[2], lines[3], lines[8], lines[9], lines[10], lines[13]] },
    { title: "Academics & teaching", items: [lines[4], lines[5], lines[6], lines[7], lines[11], lines[12], lines[15]] },
    { title: "Research, outreach & milestones", items: [lines[14], lines[16], lines[17], lines[18]], span: true },
  ];
  return <><Heading title="Summary · Clinical works" help="Resident logbook report" action={<Button className="bg-forest text-white hover:bg-deep print:hidden" disabled={!postingRows || thesisState !== "loaded"} onClick={() => window.print()}><Printer className="size-4" />Print PDF</Button>} />
    <p className="mb-5 text-sm font-medium text-soft-ink">{user?.name} · {department.name}{data.profile?.collegeName && <> · {data.profile.collegeName}</>}</p>
    <div className="grid gap-4 md:grid-cols-2">
      {metricGroups.map((group) => (
        <section key={group.title} className={cn(box, "space-y-3", group.span && "md:col-span-2")}>
          <h2 className="font-display text-base font-semibold text-ink">{group.title}</h2>
          <dl className={cn("divide-y divide-line-soft/60", group.span && "md:grid md:grid-cols-2 md:gap-x-8 md:divide-y-0")}>
            {group.items.map(([label, value]) => (
              <div key={label} className={cn("flex items-baseline justify-between gap-3 py-2.5 text-sm", group.span && "md:border-b md:border-line-soft/60")}>
                <dt className="text-soft-ink">{label}</dt>
                <dd className="font-semibold tabular-nums text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
    <div className="mt-6 inline-flex flex-wrap rounded-xl border border-line-soft bg-white p-1 print:hidden" role="tablist" aria-label="Summary sections">
      {([
        ["all", "All"],
        ["short-cases", "Short cases"],
        ["sections", "Clinical & academics"],
        ["postings", "Postings"],
      ] as const).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={summaryTab === key}
          onClick={() => setSummaryTab(key)}
          className={cn("rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors", summaryTab === key ? "bg-forest text-white" : "text-soft-ink hover:bg-mist hover:text-forest")}
        >
          {label}
        </button>
      ))}
    </div>
    <div className="mt-6 space-y-6">
      <section aria-label="Short case details" className={cn("space-y-3", summaryTab !== "all" && summaryTab !== "short-cases" && "hidden print:block")}><h2 className="font-display text-xl font-semibold text-ink">Short case details</h2>
        {shortCases.length === 0 && <p className="text-sm text-helper">No short cases to print.</p>}
        {shortCases.map((row) => <article className={`${box} break-inside-avoid space-y-2`} key={row.id}>
          <h3 className="font-semibold text-ink">{row.diagnosisFinal}</h3><p className="text-xs font-medium text-helper">{row.date} · {row.status}</p>
          <ReportFields fields={[["Age", row.patientAge], ["Sex", row.patientGender], ["Unit", row.customFields?.psychiatryUnit], ["Consultant", row.customFields?.psychiatryConsultantName ?? row.supervisorName],
            ["Seen in", row.customFields?.psychiatrySeenIn], ["Tags", formatShortCaseChips(row.customFields?.psychiatryTags)], ["Activities", formatShortCaseChips(row.customFields?.psychiatryActivities)],
            ["Medical diagnosis", row.customFields?.psychiatryMedicalDiagnosis], ["Management plan (earlier entry)", row.managementPlan], ["Management / learning outcome", row.learningPoints]]} />
        </article>)}
      </section>
      <div className={cn("space-y-6", summaryTab !== "all" && summaryTab !== "sections" && "hidden print:block")}>
        {Object.entries(psychiatryPages).map(([section, page]) => {
          const entries = valid.filter((row) => row.section === section);
          if (!entries.length) return null;
          const title = section.startsWith("psy-") ? `Clinical psychology · ${page.title}` : page.title;
          return <section key={section} aria-label={title} className="space-y-3"><h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
            {entries.map((row) => <article key={row.id} className={`${box} space-y-2`}>
              <p className="font-semibold text-ink">{row.month && monthLabel(row.month)}{row.month && " · "}{reviewLabels[row.status]}</p>
              {page.shared && <p className="text-sm font-medium text-forest">{display(entryRow(row, page).role)}</p>}
              {row.coPresenter && row.residentName && <p className="text-sm text-ink">Presented by {row.residentName}</p>}
              <ReportFields fields={reportEntryFields(row, page)} />
              {formatMonthlyTableRows(row.diagnosisRows ?? []).map((diagnosisRow, index) => <div key={index} className="break-inside-avoid border-t border-line-soft pt-2">
                <ReportFields fields={page.columns.map(([key, label]) => [label, diagnosisRow[key as keyof typeof diagnosisRow]])} />
              </div>)}
            </article>)}
          </section>;
        })}
      </div>
      <section className={cn("space-y-3", summaryTab !== "all" && summaryTab !== "postings" && "hidden print:block")}><h2 className="font-display text-xl font-semibold text-ink">Postings</h2>
        {postingError ? <p role="alert" className="text-sm text-terracotta">Unable to load postings. Reload before printing.</p> : !postingRows ? <p role="status" className="text-sm text-helper">Loading postings…</p> :
          <div className="space-y-3">{postingRows.length === 0 && <p className="text-sm text-helper">No postings to print.</p>}
            {postingRows.map((row) => <article key={row.id} className={`${box} break-inside-avoid`}>
              <h3 className="font-semibold text-ink">{postings.find(({ value }) => value === row.ward)?.name ?? row.ward}</h3>
              <ReportFields fields={[["Start date", row.startDate], ["End date", row.endDate], ["Consultant", row.supervisorName], ["Status", row.status]]} />
            </article>)}
          </div>}
      </section>
    </div>
  </>;
}

function reportEntryFields(row: Entry, page: PsychiatryPage): Array<[string, unknown]> {
  const fields: Array<[string, unknown]> = page.fields.flatMap(({ key, label }): Array<[string, unknown]> => {
    if (key === "reviewerId") {
      if (page.unitChief) return [[label, row.consultantId == null ? "—" : (row.consultantName ?? "—")]];
      return [[row.section === "psy-month" ? "Verifier" : label, row.consultantName ?? row.reviewerName]];
    }
    if (key === "facultyAttendees") return [[label, row.facultyAttendeeNames]];
    if (key === "coPresenters") return row.coPresenterNames?.length ? [[label, row.coPresenterNames]] : [];
    if (key === "facultyCoPresenters") return row.facultyCoPresenterNames?.length ? [[label, row.facultyCoPresenterNames]] : [];
    if (key === "attendees") return [[label, ["comm", "a_cme"].includes(row.section) ? row.attendeeNames : row.pgAttendeeNames]];
    if (key === "diagnosis" && row.section === "a_cp") return [[label, row.values.diagnosis || psychiatrySessionTitle(row.values)]];
    return [[label, row.values[key]]];
  });
  if (page.reviewer === "hod" && row.reviewerName) {
    fields.push([hodReviewerLabel(row), row.reviewerName]);
  }
  if (row.own === false && row.pgAttendeeNames === undefined && row.facultyAttendeeNames === undefined && !["comm", "a_cme"].includes(row.section)) {
    fields.push(["Attended by", row.attendeeNames]);
  }
  if (row.section === "long" && !row.values.month) {
    fields.push(["Date of admission", row.values.admittedAt], ["Date of discharge", row.values.dischargedAt]);
    if (!row.values.admittedAt && !row.values.dischargedAt) {
      fields.push(["When admitted", row.values.admission]);
    }
  }
  if (!page.fields.some((item) => item.key === "date") && !row.values.month) {
    fields.push(["Date", row.values.date]);
  }
  return fields;
}

function ReportFields({ fields }: { fields: Array<[string, unknown]> }) {
  return <dl className="grid gap-2.5 sm:grid-cols-2">{fields.filter(([, value]) => value != null && value !== "" && (!Array.isArray(value) || value.length > 0))
    .map(([label, value]) => <div className="min-w-0 break-words" key={label}><dt className="text-xs font-bold uppercase tracking-wide text-helper">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap text-sm text-ink">{display(value)}</dd></div>)}</dl>;
}

function iconFor(section: string) {
  if (section === "home") return Home;
  if (["opd", "ward", "postings"].includes(section)) return CalendarDays;
  if (section === "summary") return Printer;
  if (section.startsWith("a_")) return BookOpen;
  if (["short-cases", "long", "proc"].includes(section)) return Stethoscope;
  if (["cl", "emer", "psy", "comm"].includes(section)) return Activity;
  return FileText;
}

export function PsychiatryWorkspace({ onSignOut, accessNotice, demoBanner }: { onSignOut: () => void; accessNotice?: ReactNode; demoBanner?: ReactNode }) {
  const [location, navigate] = useLocation();
  const user = useCurrentUser();
  const { department } = useDepartment();
  const studentId = user?.studentProfileId;
  const [bundle, setBundle] = useState<{ records: Entry[]; data: ResidentData } | null>(null);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(false);
  const [notifications, setNotifications] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [section = "home", action, extra] = location.startsWith(`${PSYCHIATRY_BASE}/`) ? location.slice(PSYCHIATRY_BASE.length + 1).split("/") : [];
  const activeSectionKey = parentSection(section);
  const activeGroupLabel = psychiatryNavigation.find((group) => group.links.some(([key]) => key === activeSectionKey))?.label ?? psychiatryNavigation[0].label;
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => ({ [activeGroupLabel]: true }));

  useEffect(() => {
    setOpenGroups((prev) => (prev[activeGroupLabel] ? prev : { ...prev, [activeGroupLabel]: true }));
  }, [activeGroupLabel]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!studentId) return;
    try {
      const [records, data] = await Promise.all([
        apiGet<Entry[]>(`${endpoint}/entries`, { signal }), apiGet<ResidentData>(`/api/students/${studentId}/logs`, { signal }),
      ]);
      if (!signal?.aborted) { setBundle({ records, data }); setError(""); }
    } catch {
      if (!signal?.aborted) setError("Unable to load your Psychiatry logbook.");
    }
  }, [studentId]);
  useEffect(() => {
    const controller = new AbortController();
    setBundle(null);
    setError("");
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  useEffect(() => { setMenu(false); setNotifications(false); setAddOpen(false); }, [location]);

  function saved() {
    navigate(entryLink(parentSection(section)));
    void refresh();
  }

  function content() {
    if (!studentId) return <p role="alert" className="text-sm text-terracotta">An active resident profile is required.</p>;
    if (section === "short-cases") return <PsychiatryShortCasesPage key={location} mode={action === "new" ? "add" : extra === "edit" ? "edit" : "list"} entryId={Number(action)} onSave={() => void refresh()} />;
    if (section === "postings") return <PostingsPage />;
    if (error) return <div className={box}><p role="alert" className="text-sm text-terracotta">{error}</p><Button className="mt-3" variant="outline" onClick={() => void refresh()}>Try again</Button></div>;
    if (!bundle) return <p role="status" className="text-sm text-helper">Loading your Psychiatry logbook…</p>;
    const { records, data } = bundle;
    if (section === "home") return <HomePage records={records} data={data} />;
    if (section === "summary") return <Summary records={records} data={data} studentId={studentId} />;
    if (section === "psy") return <><Heading title="Clinical psychology" /><div className="space-y-6">{(["psy-intervention", "psy-assessment", "psy-month"] as const).map((key) => <WorkList key={key} section={key} page={key === "psy-month" ? { ...psychiatryPages[key], title: "Monthly sign-off" } : psychiatryPages[key]} records={records.filter((entry) => entry.section === key)} />)}</div></>;
    const page = psychiatryPages[section];
    if (!Object.hasOwn(psychiatryPages, section) || !page) return <p role="alert" className="text-sm text-ink">This Psychiatry page was not found. <Link href={entryLink("home")} className="font-semibold text-forest underline">Go to Home</Link></p>;
    const list = records.filter((entry) => entry.section === section);
    if (action === "new") return <EntryForm key={location} section={section} page={page} existing={list} onSaved={saved} />;
    if (action) {
      const record = list.find((entry) => entry.id === Number(action));
      if (!record && page.shared && /^\d+$/.test(action)) return <DepartmentSession key={location} section={section} id={Number(action)} page={page} />;
      if (!record) return <p role="alert" className="text-sm text-ink">This entry is unavailable. <Link className="font-semibold text-forest underline" href={entryLink(parentSection(section))}>Back</Link></p>;
      if (extra === "edit" && canEditEntry(record, page)) return <EntryForm key={location} section={section} page={page} entry={record} existing={list} onSaved={saved} />;
      return <EntryDetails entry={record} page={page} />;
    }
    return <div className="space-y-5">{section === "thesis" && <ThesisPageView hiddenMilestones={["dataCollectionStartDate", "dataCollectionEndDate"]} />}<WorkList key={section} section={section} page={page} records={list} /></div>;
  }

  const returned = bundle?.records.filter((row) => row.own && row.status === "rejected") ?? [];
  const returnedShort = bundle?.data.caseLogs.filter((row) => isPsychiatryShortCase(row) && row.status === "rejected") ?? [];
  const notificationCount = returned.length + returnedShort.length;
  return <div className="mobile-psychiatry min-h-screen bg-background text-ink">
    {menu && <div className="fixed inset-0 z-20 bg-scrim backdrop-blur-[2px] lg:hidden" aria-hidden="true" onClick={() => setMenu(false)} />}
    <aside className={`${menu ? "flex" : "hidden"} fixed inset-y-0 left-0 z-30 w-64 flex-col border-r border-line-soft bg-white/95 backdrop-blur-sm lg:flex print:hidden`}>
      <div className="flex items-center gap-3 border-b border-line-soft px-4 py-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-forest text-white shadow-sm">
          <BookOpenCheck className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-base font-bold text-ink">E-Logbook</p>
          <p className="text-xs text-helper">Clinical training records</p>
        </div>
        <button type="button" className="grid min-h-10 min-w-10 place-items-center rounded-xl text-forest hover:bg-mist lg:hidden" aria-label="Close menu" onClick={() => setMenu(false)}><X className="size-5" aria-hidden="true" /></button>
      </div>
      <nav aria-label="Psychiatry logbook" className="flex-1 space-y-2 overflow-y-auto px-3 py-4">
        {psychiatryNavigation.map((group) => {
          const isOpen = Boolean(openGroups[group.label]);
          return (
            <div key={group.label} className="space-y-1">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenGroups((prev) => ({ ...prev, [group.label]: !isOpen }))}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-helper transition-colors hover:bg-mist hover:text-forest"
              >
                <span>{group.label}</span>
                <ChevronDown className={cn("size-4 transition-transform duration-200", isOpen ? "rotate-0" : "-rotate-90")} aria-hidden="true" />
              </button>
              {isOpen && (
                <div className="space-y-0.5 pb-2">
                  {group.links.map(([key, label]) => {
                    const Icon = iconFor(key);
                    const active = activeSectionKey === key;
                    return (
                      <Link
                        key={key}
                        href={entryLink(key)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors",
                          active ? "bg-forest font-semibold text-white shadow-sm" : "text-soft-ink hover:bg-mist hover:text-forest"
                        )}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-line-soft p-3">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-line-soft bg-mist/60 px-3 py-2.5">
          <Link className="min-w-0 flex-1 rounded-md hover:underline" href="/profile">
            <p className="truncate text-sm font-semibold text-ink">{user?.name}</p>
            <p className="text-xs text-helper">Resident</p>
          </Link>
          <div className="flex items-center gap-1">
            <Link href="/cases/legacy" aria-label="Older case records" title="Older case records" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-soft-ink transition-colors hover:bg-white hover:text-forest"><BookOpen className="size-4" aria-hidden="true" /></Link>
            <button type="button" aria-label="Sign out" className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-soft-ink transition-colors hover:bg-white hover:text-forest" onClick={onSignOut}><LogOut className="size-4" aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </aside>
    <div className="lg:ml-64 print:m-0">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line-soft bg-white/90 px-4 py-3 backdrop-blur-xl md:px-6 print:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <button className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-line-soft bg-white text-forest hover:bg-mist lg:hidden" type="button" aria-label="Open menu" onClick={() => setMenu(true)}><Menu className="size-5" aria-hidden="true" /></button>
          <div className="hidden h-6 w-px bg-sage lg:block" />
          <div className="min-w-0">
            <p className="truncate font-display text-base font-bold text-ink">{department.name.toLowerCase().startsWith("department of") ? department.name : `Department of ${department.name}`}</p>
            <p className="text-xs font-medium text-helper">Resident workspace</p>
          </div>
        </div>
        <div className="relative flex items-center gap-2">
          <Button variant="outline" size="sm" className="border-line-soft bg-white text-forest hover:bg-mist" asChild><Link href={entryLink("summary")}><Printer className="size-4" aria-hidden="true" /><span>Print</span></Link></Button>
          <Button variant="outline" size="sm" className="relative border-line-soft bg-white text-forest hover:bg-mist" aria-label="Notifications" aria-expanded={notifications} onClick={() => setNotifications(!notifications)}>
            <Bell className="size-4" aria-hidden="true" />
            {notificationCount > 0 && <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-terracotta px-1.5 text-[11px] font-bold text-white">{notificationCount}</span>}
          </Button>
          {notifications && <>
            <div className="fixed inset-0 z-20" aria-hidden="true" onClick={() => setNotifications(false)} />
            <div className="absolute right-0 top-12 z-30 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-line-soft bg-white p-4 shadow-[0_20px_50px_color-mix(in_srgb,var(--gothos-forest)_12%,transparent)]">
              <p className="mb-2 font-display text-sm font-bold text-ink">Notifications</p>
              {returned.map((row) => <Link key={row.id} className="block rounded-lg px-2 py-1.5 text-sm font-medium text-forest transition-colors hover:bg-mist" href={`${entryLink(row.section)}/${row.id}`}>{psychiatryPages[row.section]?.title} entry returned</Link>)}
              {returnedShort.map((row) => <Link key={`short-${row.id}`} className="block rounded-lg px-2 py-1.5 text-sm font-medium text-forest transition-colors hover:bg-mist" href={`${SHORT_CASES_PATH}/${row.id}/edit`}>Short case returned</Link>)}
              {!notificationCount && <p className="text-sm text-helper">No returned entries.</p>}
            </div>
          </>}
        </div>
      </header>
      <main className="mx-auto min-h-[85vh] max-w-[1200px] p-4 sm:p-7 print:p-0">{demoBanner && <div className="print:hidden">{demoBanner}</div>}{accessNotice}{content()}</main>
      {!action && <nav aria-label="Psychiatry main pages" className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-20 flex border-t border-line-soft bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden print:hidden">
        <Link href={entryLink("home")} aria-current={section === "home" ? "page" : undefined} className="flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-soft-ink aria-[current=page]:text-forest"><Home className="size-5" aria-hidden="true" />Home</Link>
        <Link href={SHORT_CASES_PATH} aria-current={section === "short-cases" ? "page" : undefined} className="flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-soft-ink aria-[current=page]:text-forest"><Stethoscope className="size-5" aria-hidden="true" />Short cases</Link>
        <button type="button" onClick={() => setAddOpen(true)} aria-label="Add to your logbook" aria-haspopup="dialog" aria-expanded={addOpen} className="flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-forest"><span className="grid size-10 place-items-center rounded-2xl bg-forest text-white shadow-sm"><Plus className="size-5" aria-hidden="true" /></span>Add</button>
        <Link href={entryLink("summary")} aria-current={section === "summary" ? "page" : undefined} className="flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-soft-ink aria-[current=page]:text-forest"><ChartNoAxesCombined className="size-5" aria-hidden="true" />Summary</Link>
        <button type="button" onClick={() => setMenu(true)} aria-label="All Psychiatry pages" aria-expanded={menu} className="flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-soft-ink"><Menu className="size-5" aria-hidden="true" />More</button>
      </nav>}
      <PsychiatryAddSheet open={addOpen} onOpenChange={setAddOpen} iconFor={iconFor} />
    </div>
  </div>;
}

export function PsychiatryReviewPage() {
  const user = useCurrentUser();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [error, setError] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const queue = useRef<HTMLDivElement | null>(null);
  const reviewsController = useRef<AbortController | null>(null);
  const loadReviews = useCallback(async () => {
    reviewsController.current?.abort();
    const controller = new AbortController();
    reviewsController.current = controller;
    setError("");
    setRows(null);
    try {
      const result = await apiGet<Entry[]>(`${endpoint}/reviews${history ? "?view=history" : ""}`, { signal: controller.signal });
      if (!controller.signal.aborted) setRows(result);
    } catch {
      if (!controller.signal.aborted) setError("Unable to load Psychiatry reviews.");
    }
  }, [history]);
  useEffect(() => {
    void loadReviews();
    return () => reviewsController.current?.abort();
  }, [loadReviews]);
  const reviewPage = selected && psychiatryPages[selected.section];
  async function review(status: "verified" | "rejected") {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiPatch(`${endpoint}/reviews/${selected.id}`, { status, ...(reviewPage?.noComment ? {} : { comment }), revision: selected.revision });
      setRows((current) => current?.filter((row) => row.id !== selected.id) ?? []);
      setSelected(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Unable to review this entry."); }
    finally { setBusy(false); }
  }
  const openReview = (row: Entry, trigger: HTMLButtonElement) => {
    reviewTrigger.current = trigger;
    setError("");
    setComment("");
    setSelected(row);
  };
  return <div className="space-y-5" ref={queue} tabIndex={-1}><Heading title="Psychiatry reviews" help="Faculty & HOD review" />
    {user?.role === "hod" && <UnitChiefsPanel />}
    {error && !selected && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-terracotta-border bg-terracotta-soft p-3.5 text-sm text-terracotta"><span>{error}</span>{!rows && <Button type="button" variant="outline" size="sm" onClick={() => void loadReviews()}>Retry</Button>}</div>}
    <div className="inline-flex rounded-xl border border-line-soft bg-white p-1">
      {([[false, "Pending"], [true, "History"]] as const).map(([view, title]) => (
        <button
          key={String(view)}
          type="button"
          disabled={busy}
          onClick={() => { if (history !== view) { setHistory(view); setSelected(null); } }}
          className={cn("rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors disabled:opacity-50", history === view ? "bg-forest text-white" : "text-soft-ink hover:bg-mist hover:text-forest")}
        >
          {title}
        </button>
      ))}
    </div>
    {!rows && !error && <p role="status" className="text-sm text-helper">Loading reviews…</p>}
    {rows?.length === 0 && <p className={cn(box, "text-sm text-helper")}>{history ? "No review history yet." : "No pending reviews."}</p>}
    {rows && rows.length > 0 && <ul className="space-y-3">{rows.map((row) => {
      const page = psychiatryPages[row.section];
      return <li key={row.id} className={cn(box, "flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5")}>
        <div className="min-w-0 space-y-1 break-words">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold text-ink">{page?.title}</h2>
          </div>
          <p className="text-sm text-helper">{row.residentName} · {display(row.month ?? row.values.month ?? row.values.date ?? row.values.admittedAt)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Flag status={row.status} monthly={Boolean(page?.monthly)} shared={page?.shared} />
          <Button className="min-h-10 border-line-soft text-forest hover:bg-mist" variant="outline" disabled={busy} onClick={(event) => openReview(row, event.currentTarget)}>{history ? "Open" : "Review"}</Button>
        </div>
      </li>;
    })}</ul>}
    <Dialog open={Boolean(selected && reviewPage)} onOpenChange={(open) => { if (!open && !busy) setSelected(null); }}>
      <DialogContent className="max-w-3xl grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-hidden border-line-soft bg-white" onCloseAutoFocus={(event) => {
        event.preventDefault();
        (reviewTrigger.current?.isConnected ? reviewTrigger.current : queue.current)?.focus();
      }}>
        <DialogTitle className="font-display text-xl text-ink">{history ? "Review history" : "Review Psychiatry entry"}</DialogTitle>
        <DialogDescription className="text-sm text-helper">{selected?.residentName}{reviewPage && ` · ${reviewPage.title}`}</DialogDescription>
        {selected && reviewPage && <div className="min-w-0 overflow-y-auto pr-1"><EntryDetails entry={selected} page={reviewPage} inReview /></div>}
        {reviewPage && (history ? <div className="border-t border-line-soft pt-3"><Button variant="outline" className="border-line-soft text-forest hover:bg-mist" onClick={() => setSelected(null)}>Close</Button></div> : <div className="space-y-3 border-t border-line-soft pt-4">
          {error && <p role="alert" className="text-sm text-terracotta">{error}</p>}
          {!reviewPage.noComment && <label className="block space-y-1.5 text-sm font-medium text-ink"><span>Review comments</span><Textarea className={inputStyle} maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} /></label>}
          <div className="psychiatry-review-actions flex flex-wrap gap-2">
            <Button className="bg-forest text-white hover:bg-deep" disabled={busy} onClick={() => void review("verified")}>{reviewPage.monthly ? "Sign month" : "Verify"}</Button>
            <Button disabled={busy} variant="outline" className="border-terracotta-border text-terracotta hover:bg-terracotta-soft" onClick={() => void review("rejected")}>Return</Button>
          </div>
        </div>)}
      </DialogContent>
    </Dialog>
  </div>;
}
