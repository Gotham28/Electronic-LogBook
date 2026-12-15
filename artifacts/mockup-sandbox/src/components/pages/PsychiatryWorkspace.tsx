import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Link, Redirect, useLocation } from "wouter";
import { ArrowRight, ChevronRight, ClipboardList, Plus, Printer, RotateCcw } from "lucide-react";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  PSYCHIATRY_BASE, PSYCHIATRY_ICUS, psychiatryNavigation, PSYCHIATRY_OPD_LOCATIONS, psychiatryFieldVisible, psychiatryPages, psychiatryPresentedByMe,
  psychiatryDiagnosisLabel, psychiatrySessionTitle, resolvePsychiatryDiagnosis, longCaseAdditionalDiagnosisFields, psychiatryActivityLabel,
  psychiatryAdditionalDiagnosisLimit, psychiatryOtherMaxCount, psychiatryOtherPrefix, psychiatryOtherTextLimit,
  normalizePsychiatryOpdLocation, SHORT_CASE_ACTIVITIES, SHORT_CASE_REFERRALS, SHORT_CASE_TAGS, isPsychiatryShortCase,
  psychiatryEntryTakesRating, psychiatryReviewIssue, psychiatrySessionType, PSYCHIATRY_REVIEW_RATING_LABELS, type PsychiatryReviewRating,
  type PsychiatryDiagnosisRow, type PsychiatryField, type PsychiatryPage, type PsychiatryValues,
} from "@workspace/api-zod";
import { apiGet, apiPatch, apiPost } from "@/lib/apiClient";
import { useDepartment } from "@/lib/department-context";
import { useCurrentUser } from "@/hooks/use-current-user";
import { localDateValue } from "@/lib/quarterly-appraisal";
import { formatLogbookDate } from "@/lib/logbook-config";
import { cn } from "@/lib/utils";
import { statusBadgeClasses } from "@/lib/status-styles";
import { FreshFormSection, FreshFormShell } from "@/components/forms/FreshFormShell";
import type { SummaryEntry } from "@/components/Dashboard";
import { useIsMobile } from "@/hooks/use-mobile";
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
import { ReviewRatingFields } from "@/components/ReviewRatingFields";
import { PsychiatryReport, reportDate, reportMonth, type ReportEntry } from "@/components/pages/PsychiatryReport";
import { PSYCHIATRY_GROUPS, psychiatryGroupLinks, psychiatrySectionIcon, psychiatryShortLabel } from "@/lib/psychiatry-navigation";
import { executePendingCreateReturn, readPendingCreateReturn, type PendingCreateReturn } from "@/lib/log-create-navigation";

type Diagnosis = { code: string; title: string; uri: string };
type StoredRow = Partial<PsychiatryDiagnosisRow> & { diagnosis: Diagnosis; additionalDiagnoses?: Diagnosis[] };
type Entry = {
  id: number; section: string; values: Record<string, string | string[] | Diagnosis>; diagnosisRows: StoredRow[]; month?: string;
  status: "draft" | "pending" | "verified" | "rejected" | "recorded"; reviewNote?: string; own?: boolean;
  reviewRating?: PsychiatryReviewRating | null; reviewedAt?: string | null;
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
  managementPlan?: string; learningPoints?: string; reviewRating?: PsychiatryReviewRating | null; facultyRemarks?: string | null; reviewedAt?: string | null }>;
  profile: { collegeName?: string | null; registrationNumber: string | null; joiningYear: string | null; mentorName: string | null; dateOfJoining: string | null } };
type ReportPosting = { id: number; ward: string; startDate: string; endDate: string; supervisorName: string | null; status: string };
type Thesis = { protocolStatus: string; midTermStatus: string; finalSubmissionStatus: string; iecClearanceDate: string | null };
const endpoint = "/api/psychiatry";
const box = "rounded-2xl border border-line-soft bg-white p-5 shadow-[0_12px_32px_color-mix(in_srgb,var(--gothos-forest)_5%,transparent)]";
const selectStyle = "h-10 w-full rounded-xl border border-line-soft bg-white px-3 text-base text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-ring/20 sm:text-sm";
const inputStyle = "rounded-xl border-line-soft bg-white focus-visible:border-forest";
const entryFieldsSection = { id: "psychiatry-entry-fields", label: "Entry details" };
const diagnosisRowsSection = { id: "psychiatry-entry-diagnoses", label: "Diagnoses" };
const entrySections = [entryFieldsSection];
const monthlyEntrySections = [entryFieldsSection, diagnosisRowsSection];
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

function Heading({ title, help, action, fresh }: { title: string; help?: string; action?: ReactNode; fresh?: boolean }) {
  return <div className="mb-6 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0">
    {help && <p className="page-eyebrow mb-1">{help}</p>}
    <h1 className={cn("page-title font-display font-bold tracking-tight", fresh && "fp-psychiatry-title")}>{title}</h1>
  </div>{action}</div>;
}

const reviewChipTones = {
  draft: "fp-chip--draft", pending: "fp-chip--pending", verified: "fp-chip--verified",
  rejected: "fp-chip--returned", recorded: "fp-chip--verified",
};

function Flag({ status, monthly, shared, fresh = false }: { status: Entry["status"]; monthly?: boolean; shared?: boolean; fresh?: boolean }) {
  const name = status === "verified" ? monthly ? "Signed" : shared ? "Chair verified" : "Verified" : reviewLabels[status];
  const toneKey = status === "recorded" ? "verified" : status === "draft" ? "pending" : status;
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold", statusBadgeClasses(toneKey), fresh && "fp-chip", fresh && reviewChipTones[status])}>{name}</span>;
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

function Table({ columns, rows, actions, replacedOnPhone }: { columns: PsychiatryPage["columns"]; rows: Array<{ id?: number; [key: string]: unknown }>; actions?: (id: number) => ReactNode; replacedOnPhone?: boolean }) {
  return <div className={cn("overflow-x-auto rounded-2xl border border-line-soft bg-white shadow-[0_8px_24px_color-mix(in_srgb,var(--gothos-forest)_4%,transparent)]", replacedOnPhone && "fp-psychiatry-legacy-list")}>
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
  return { ...entry.values, ...(title !== undefined ? { topic: title } : {}), ...(entry.section === "a_sem" ? { sessionType: psychiatrySessionType(entry.values) } : {}), id: entry.id, status: entry.status, monthly: Boolean(page.monthly), shared: page.shared, reviewerName,
    attendeeCount: entry.attendeeNames?.length, attendeeNames: entry.attendeeNames, coPresenter: entry.coPresenter,
    role: page.shared ? entry.own ? entry.values.role ?? (entry.section === "a_intern" ? "Conducted" : "Presented") : entry.coPresenter ? "Co-presented" : entry.own === false ? "Attended" : undefined : entry.values.role,
    period: entry.values.month || ([entry.values.admittedAt, entry.values.dischargedAt].filter(Boolean).join(" – ") || entry.values.date || undefined),
  };
}

function entryTitle(entry: Entry, page: PsychiatryPage) {
  const { name, activity } = entry.values;
  return psychiatrySessionTitle(entry.values)
    || (typeof name === "string" && name)
    || (typeof activity === "string" && activity)
    || page.title;
}

function entryDate(entry: Entry) {
  const date = entry.values.date ?? entry.values.admittedAt;
  return typeof date === "string" ? date : "";
}

function FreshEntryCards({ records, page }: { records: Entry[]; page?: PsychiatryPage }) {
  if (!records.length) return <p role="status" className="hidden fp-psychiatry-entry-empty fp-card fp-logbook-notice">Nothing here yet.</p>;
  return <ul className="hidden fp-psychiatry-entry-list" role="list">
    {records.map((entry) => {
      const entryPage = page ?? psychiatryPages[entry.section];
      if (!entryPage) return null;
      const month = entry.month ?? entry.values.month;
      const day = entryDate(entry);
      const date = typeof month === "string" && month ? monthLabel(month) : day && formatLogbookDate(day);
      return <li key={entry.id} className="fp-card">
        <Link href={`${entryLink(entry.section)}/${entry.id}`} className="fp-logbook-entry">
          <span className="fp-logbook-entry-copy">
            <strong>{entryTitle(entry, entryPage)}</strong>
            {date && <span>{date}</span>}
            <Flag fresh status={entry.status} monthly={Boolean(entryPage.monthly)} shared={entryPage.shared} />
          </span>
          <ChevronRight size={16} aria-hidden="true" />
        </Link>
      </li>;
    })}
  </ul>;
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
  const filteredMonths = hasMonthlyRows ? records.filter((entry) => !monthFilter || monthFilter === entry.month) : [];
  const monthCards = hasMonthlyRows ? filteredMonths.map((entry) => {
    const rows = entry.diagnosisRows;
    const sum = (visit?: string) => rows.filter((row) => !visit || row.visit === visit).reduce((total, row) => total + (row.count ?? 0), 0);
    return <article className={`${box} fp-psychiatry-legacy-list space-y-4`} key={entry.id}>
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
  return <div className="fp-psychiatry-list space-y-4">
    <Heading fresh title={page.title} help={hasMonthlyRows ? page.title : undefined} action={<Button className="bg-forest text-white hover:bg-deep" asChild><Link href={`${entryLink(section)}/new`}>{page.add}</Link></Button>} />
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
    {hasMonthlyRows ? <>
      <FreshEntryCards records={filteredMonths} page={page} />
      {monthCards?.length ? monthCards : <p className={cn(box, "fp-psychiatry-legacy-list text-sm text-helper")}>Nothing here yet.</p>}
    </> : departmentWide && error ? <p role="alert" className="rounded-xl border border-terracotta-border bg-terracotta-soft p-3 text-sm text-terracotta">{error}</p> : departmentWide && !departmentRecords ?
      <p role="status" className="text-sm text-helper">Loading department sessions…</p> : <>
      <FreshEntryCards records={tableRows} page={page} />
      <Table replacedOnPhone columns={page.columns} rows={tableRows.map((entry) => entryRow(entry, page))}
        actions={(id) => {
          const row = page.shared ? records.find((entry) => entry.id === id) : undefined;
          const label = row?.coPresenter ? "Open co-presented session" : row && !row.own ? "Open attended session" : "Open";
          return <Link className="font-semibold text-forest underline-offset-4 hover:underline" href={`${entryLink(section)}/${id}`}>{label}</Link>;
        }} />
    </>}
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
      className="fp-chip rounded-full border border-line-soft bg-white px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:bg-mist aria-pressed:border-forest aria-pressed:bg-forest aria-pressed:text-white sm:px-3.5 sm:text-sm">{text}</button>)}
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
    <div className="flex flex-wrap gap-2">{field.choices?.map((choice) => <label key={choice} className="fp-chip cursor-pointer rounded-full border border-line-soft bg-white px-3.5 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-mist has-checked:border-forest has-checked:bg-forest has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-ring/30">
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
  return <div className="space-y-4 rounded-2xl border border-line-soft bg-mist/50 p-3 sm:p-5 max-sm:bg-white">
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
      {mode === "referrals" && <FormField field={{ key: "medical", label: "Medical diagnosis", kind: "text", maxLength: 500 }} value={row.medical} roster={[]} section="" set={(medical) => change({ ...row, medical: String(medical) })} />}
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
    // A session saved before the Type choice existed is a Seminar.
    const fallback = field.kind === "chips" ? [] : field.key === "sessionType" ? "Seminar" : entry ? "" :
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

function EntryForm({ section, page, entry, existing = [], createReturn = null, onSaved }: { section: string; page: PsychiatryPage; entry?: Entry; existing?: Entry[]; createReturn?: PendingCreateReturn | null; onSaved: () => void }) {
  const user = useCurrentUser();
  const isMobile = useIsMobile();
  const [, navigate] = useLocation();
  const defaultCancelHref = entryLink(parentSection(section));
  const [pendingCreateReturn] = useState<PendingCreateReturn | null>(() => (
    isMobile && !entry ? createReturn : null
  ));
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

  const cancel = isMobile && !entry && pendingCreateReturn ? (
    <Button
      type="button"
      variant="outline"
      className="fp-btn fp-btn--ghost border-line-soft text-forest hover:bg-mist"
      onClick={() => {
        if (executePendingCreateReturn(pendingCreateReturn) === "skipped") {
          navigate(defaultCancelHref);
        }
      }}
    >
      Cancel
    </Button>
  ) : (
    <Button variant="outline" className="fp-btn fp-btn--ghost border-line-soft text-forest hover:bg-mist" asChild><Link href={defaultCancelHref}>Cancel</Link></Button>
  );
  const hasDiagnosisRows = page.monthly && page.monthly !== "signoff";

  return <FreshFormShell
    mobile={isMobile}
    sections={hasDiagnosisRows ? monthlyEntrySections : entrySections}
    formClassName={cn(box, "fp-psychiatry-form max-w-3xl space-y-5 sm:p-6")}
    onSubmit={save}
    page={{
      heading: <Heading title={entry ? `Edit ${page.add.replace(/^Add /, "")}` : page.add} help="New entry" action={isMobile ? undefined : cancel} />,
      notice: entry?.status === "verified" && <p role="status" className="mb-4 max-w-3xl rounded-xl border border-ochre-border bg-ochre-soft p-3.5 text-sm text-ink">Editing a verified entry sends it back for verification.</p>,
      footer: (
        <div className="fp-psychiatry-form-actions flex flex-wrap gap-2 border-t border-line-soft pt-4">
          {isMobile && cancel}
          {page.draft && entry?.status !== "verified" && <Button type="submit" value="draft" variant="outline" className="fp-btn fp-btn--ghost min-h-11 border-line-soft text-forest hover:bg-mist" disabled={busy || Boolean(existingMonth) || (needsRoster && !roster)}>Save draft</Button>}
          <Button type="submit" className="fp-btn min-h-11 bg-forest text-white hover:bg-deep" disabled={busy || Boolean(existingMonth) || (needsRoster && !roster)}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      ),
    }}
  >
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
    <FreshFormSection mobile={isMobile} section={entryFieldsSection}>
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
    </FreshFormSection>
    {hasDiagnosisRows && (
    <FreshFormSection mobile={isMobile} section={diagnosisRowsSection}>
      <div className="fp-psychiatry-section-content space-y-4 border-t border-line-soft pt-5">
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
      </div>
    </FreshFormSection>
    )}
  </FreshFormShell>;
}

function hodReviewerLabel(entry: Pick<Entry, "status" | "reviewerRole">) {
  if (entry.status !== "verified") return "To be verified by";
  return entry.reviewerRole === "hod" ? "Verified by the Head of Department" : "Verified by";
}

function unitChiefReviewerLabel(entry: Pick<Entry, "status">) {
  return entry.status === "verified" ? "Verified by unit chief" : "To be verified by unit chief";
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
  return <><Heading fresh={!inReview} title={psychiatrySessionTitle(entry.values) ?? page.title}
    action={inReview ? undefined : <div className="flex gap-2"><Button variant="outline" className="border-line-soft text-forest hover:bg-mist" asChild><Link href={entryLink(parentSection(entry.section))}>Back</Link></Button>
      {canEdit && <Button className="bg-forest text-white hover:bg-deep" asChild><Link href={`${entryLink(entry.section)}/${entry.id}/edit`}>{entry.status === "rejected" ? "Revise" : "Edit"}</Link></Button>}</div>} />
    <article className={cn(box, !inReview && "fp-card fp-psychiatry-detail", "max-w-3xl space-y-5 sm:p-6")}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft pb-3">
        {entry.residentName ? <p className="font-display text-base font-semibold text-ink">{entry.coPresenter ? `Presented by ${entry.residentName}` : entry.residentName}</p> : <span />}
        <Flag fresh={!inReview} status={entry.status} monthly={Boolean(page.monthly)} shared={page.shared} />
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
      {entry.reviewRating && entry.status === "verified" && (
        <p className="text-sm text-ink"><span className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">Rating </span>{PSYCHIATRY_REVIEW_RATING_LABELS[entry.reviewRating]}</p>
      )}
      {entry.reviewNote && (
        <div className={cn("rounded-xl border p-3.5 text-sm text-ink", entry.status === "rejected" ? "border-terracotta-border bg-terracotta-soft" : "border-ochre-border bg-ochre-soft")}>
          <p className={cn("text-[11px] font-bold uppercase tracking-[0.1em]", entry.status === "rejected" ? "text-terracotta" : "text-ochre")}>Remark</p>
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

function HomePage({ data, records, embedded, mobile }: { data: ResidentData; records: Entry[]; embedded?: boolean; mobile?: boolean }) {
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
  if (mobile) {
    const targets = [
      { label: "Short cases", count: short.filter((row) => row.status !== "rejected").length, target: config?.requiredCases },
      { label: "Academics presented", count: academics.length, target: config?.requiredAcademic },
    ];
    return <div className="fp-psychiatry-home space-y-4">
      <section className="fp-feature fp-psychiatry-progress">
        <h2>Psychiatry progress</h2>
        <p>{progress.totals.verified} of {progress.totals.total} entries verified, signed or recorded</p>
        {targets.map(({ label, count, target }) => typeof target === "number" && target > 0 ? <div key={label} className="fp-logbook-tile-details">
          <strong>{label}</strong>
          <span>{count} of {target}</span>
          <span className="fp-progress" aria-hidden="true" style={{ "--fp-progress": `${Math.min(100, count / target * 100)}%` } as CSSProperties} />
        </div> : null)}
      </section>
      <section className="space-y-2">
        <h2 className="fp-section-title">Everything you have logged</h2>
        <ul className="fp-logbook-tiles" role="list">
          {progress.sections.map((row) => <li key={row.key} className="fp-card">
            <Link href={row.href} className="fp-logbook-tile fp-psychiatry-progress-link">
              <span className="fp-logbook-tile-details">
                <strong>{row.label}</strong>
                <span>{row.total} logged{row.volumeNote && ` · ${row.volumeNote}`}</span>
                {row.total > 0 && <>
                  <span>{row.verified} verified or recorded · {row.pending} pending · {row.draft} drafts · {row.returned} returned</span>
                  <span className="fp-progress" aria-hidden="true" style={{ "--fp-progress": `${row.verified / row.total * 100}%` } as CSSProperties} />
                </>}
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </li>)}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="fp-section-title">Added to your logbook by others</h2>
        <FreshEntryCards records={added} />
      </section>
    </div>;
  }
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
    {!embedded && <section className="surface-panel overflow-hidden rounded-[22px]">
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
    </section>}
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
  const ready = Boolean(postingRows) && thesisState === "loaded";
  return <><Heading fresh title="Summary" help="Logbook report" action={<Button className="bg-forest text-white hover:bg-deep print:hidden" disabled={!ready} onClick={() => window.print()}><Printer className="size-4" />Print PDF</Button>} />
    {/* A failed load stops the report: a printed logbook must never silently miss a section. */}
    {(postingError || thesisState === "error") && <div role="alert" className="mb-4 rounded-xl border border-terracotta-border bg-terracotta-soft p-3.5 text-sm text-terracotta">
      Unable to load {postingError ? "postings" : "thesis"}. Reload the page before printing.</div>}
    {!ready && !postingError && thesisState !== "error" && <p role="status" className="text-sm text-helper">Preparing your logbook report…</p>}
    {ready && postingRows && <PsychiatryReport
      profile={{ name: user?.name, registrationNumber: data.profile?.registrationNumber, joiningYear: data.profile?.joiningYear, mentorName: data.profile?.mentorName,
        dateOfJoining: data.profile?.dateOfJoining, collegeName: data.profile?.collegeName, departmentName: department.name }}
      records={records as ReportEntry[]} shortCases={data.caseLogs} postings={postingRows} thesis={thesis}
      postingName={(ward) => postings.find(({ value }) => value === ward)?.name ?? ward} />}
  </>;
}

/** One page of tiles per sidebar group, so the sidebar does not list every section. */
function GroupPage({ groupId, records, data }: { groupId: string; records: Entry[]; data: ResidentData }) {
  const group = PSYCHIATRY_GROUPS.find((item) => item.id === groupId);
  if (!group) return <Redirect to="/" replace />;
  const tally = (key: string) => {
    if (key === "short-cases") {
      const rows = data.caseLogs.filter((entry) => isPsychiatryShortCase(entry));
      return { total: rows.length, pending: rows.filter((entry) => entry.status === "pending").length, returned: rows.filter((entry) => entry.status === "rejected").length };
    }
    const rows = records.filter((entry) => key === "psy" ? entry.section.startsWith("psy-") : entry.section === key);
    return { total: rows.filter((entry) => entry.status !== "draft").length, pending: rows.filter((entry) => entry.status === "pending").length,
      returned: rows.filter((entry) => entry.status === "rejected").length };
  };
  return <><Heading title={group.title} />
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {psychiatryGroupLinks(group.id).map((link) => {
        const counted = link.key !== "postings" && link.key !== "thesis";
        const { total, pending, returned } = counted ? tally(link.key) : { total: 0, pending: 0, returned: 0 };
        const Icon = psychiatrySectionIcon(link.key);
        return <li key={link.key}>
          <Link href={link.href} className={cn(box, "flex min-h-[72px] items-center gap-3 p-4 transition-colors hover:border-forest/40 hover:bg-mist/40")}>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-mist text-forest"><Icon className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-ink">{link.label}</span>
              {counted && <span className="block text-xs text-helper">{total === 0 ? "Nothing logged yet" : `${total} logged`}{pending > 0 && ` · ${pending} waiting`}</span>}
            </span>
            {returned > 0 && <span className="rounded-full border border-terracotta-border bg-terracotta-soft px-2 py-0.5 text-xs font-semibold text-terracotta">{returned} returned</span>}
            <ChevronRight className="size-4 shrink-0 text-helper" />
          </Link>
        </li>;
      })}
    </ul>
  </>;
}

export function PsychiatryStudentPages() {
  const [location, navigate] = useLocation();
  const user = useCurrentUser();
  const isMobile = useIsMobile();
  const studentId = user?.studentProfileId;
  const [bundle, setBundle] = useState<{ records: Entry[]; data: ResidentData } | null>(null);
  const [error, setError] = useState("");
  const [section = "home", action, extra] = location.startsWith(`${PSYCHIATRY_BASE}/`) ? location.slice(PSYCHIATRY_BASE.length + 1).split("/") : [];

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

  function saved() {
    navigate(entryLink(parentSection(section)));
    void refresh();
  }

  function content() {
    if (section === "home") return <Redirect to="/" replace />;
    if (!studentId) return <p role="alert" className="text-sm text-terracotta">An active resident profile is required.</p>;
    if (section === "short-cases") {
      const shortCasesMode = action === "new" ? "add" : extra === "edit" ? "edit" : "list";
      const shortCasesCreateReturn = isMobile && action === "new" && !extra
        ? readPendingCreateReturn("psychiatry-entry", `${SHORT_CASES_PATH}/new`)
        : null;
      return <PsychiatryShortCasesPage key={location} mode={shortCasesMode} entryId={Number(action)} createReturn={shortCasesCreateReturn} onSave={() => void refresh()} />;
    }
    if (section === "postings") return <PostingsPage />;
    if (error) return <div className={box}><p role="alert" className="text-sm text-terracotta">{error}</p><Button className="mt-3" variant="outline" onClick={() => void refresh()}>Try again</Button></div>;
    if (!bundle) return <p role="status" className="text-sm text-helper">Loading your Psychiatry logbook…</p>;
    const { records, data } = bundle;
    if (section === "summary") return <Summary records={records} data={data} studentId={studentId} />;
    if (section === "group") return <GroupPage groupId={action ?? ""} records={records} data={data} />;
    if (section === "psy") return <><Heading title="Clinical psychology" /><div className="space-y-6">{(["psy-intervention", "psy-assessment", "psy-month"] as const).map((key) => <WorkList key={key} section={key} page={key === "psy-month" ? { ...psychiatryPages[key], title: "Monthly sign-off" } : psychiatryPages[key]} records={records.filter((entry) => entry.section === key)} />)}</div></>;
    const page = psychiatryPages[section];
    if (!Object.hasOwn(psychiatryPages, section) || !page) return <p role="alert" className="text-sm text-ink">This Psychiatry page was not found. <Link href={entryLink("home")} className="font-semibold text-forest underline">Go to Home</Link></p>;
    const list = records.filter((entry) => entry.section === section);
    if (action === "new") {
      const entryCreateReturn = isMobile && !extra
        ? readPendingCreateReturn("psychiatry-entry", `${entryLink(section)}/new`)
        : null;
      return <EntryForm key={location} section={section} page={page} existing={list} createReturn={entryCreateReturn} onSaved={saved} />;
    }
    if (action) {
      const record = list.find((entry) => entry.id === Number(action));
      if (!record && page.shared && /^\d+$/.test(action)) return <DepartmentSession key={location} section={section} id={Number(action)} page={page} />;
      if (!record) return <p role="alert" className="text-sm text-ink">This entry is unavailable. <Link className="font-semibold text-forest underline" href={entryLink(parentSection(section))}>Back</Link></p>;
      if (extra === "edit" && canEditEntry(record, page)) return <EntryForm key={location} section={section} page={page} entry={record} existing={list} onSaved={saved} />;
      return <EntryDetails entry={record} page={page} />;
    }
    return <div className="space-y-5">{section === "thesis" && <ThesisPageView hiddenMilestones={["dataCollectionStartDate", "dataCollectionEndDate"]} />}<WorkList key={section} section={section} page={page} records={list} /></div>;
  }

  return <div className="space-y-5">{content()}</div>;
}

type LogbookGroup = "all" | "clinical" | "academics" | "records";
type LogbookStatus = "all" | "pending" | "rejected" | "verified";
// Which sidebar group each section sits in; the clinical psychology sub-pages sit under Clinical.
const sectionGroup = (section: string): LogbookGroup => {
  const key = section.startsWith("psy-") ? "psy" : section;
  const index = psychiatryNavigation.findIndex((group) => group.links.some(([link]) => link === key));
  return (["clinical", "academics", "records"] as const)[index] ?? "records";
};
type LogbookRow = { key: string; group: LogbookGroup; status: Entry["status"]; title: string; detail: string; when: string; month: string; href: string; monthly: boolean; shared?: boolean };

/**
 * The student's Logbook tab for the Psychiatry workspace: every entry they made, in one list, newest
 * month first, filtered by group and status (the mobile contract's Logbook tab).
 */
export function PsychiatryLogbookPage() {
  const user = useCurrentUser();
  const studentId = user?.studentProfileId;
  const [bundle, setBundle] = useState<{ records: Entry[]; data: ResidentData } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [group, setGroup] = useState<LogbookGroup>("all");
  // Mochi's "My entries" links open the Logbook on one status (?status=pending).
  const [status, setStatus] = useState<LogbookStatus>(() => {
    const requested = new URLSearchParams(window.location.search).get("status");
    return requested === "pending" || requested === "rejected" || requested === "verified" ? requested : "all";
  });
  useEffect(() => {
    if (!studentId) return;
    const controller = new AbortController();
    setError("");
    Promise.all([apiGet<Entry[]>(`${endpoint}/entries`, { signal: controller.signal }), apiGet<ResidentData>(`/api/students/${studentId}/logs`, { signal: controller.signal })])
      .then(([records, data]) => { if (!controller.signal.aborted) setBundle({ records, data }); })
      .catch(() => { if (!controller.signal.aborted) setError("Unable to load your logbook."); });
    return () => controller.abort();
  }, [studentId, attempt]);

  const rows = useMemo<LogbookRow[]>(() => {
    if (!bundle) return [];
    const text = (value: unknown) => typeof value === "string" ? value : value && typeof value === "object" && "title" in value ? String((value as Diagnosis).title) : "";
    const entries = bundle.records.filter((entry) => entry.own !== false).map((entry): LogbookRow => {
      const page = psychiatryPages[entry.section];
      const date = String(entry.month ?? entry.values.month ?? entry.values.date ?? entry.values.admittedAt ?? "");
      return {
        key: `e-${entry.id}`, group: sectionGroup(entry.section), status: entry.status,
        title: entry.section === "a_sem" ? psychiatrySessionType(entry.values) : psychiatryShortLabel(entry.section) ?? page?.title ?? entry.section,
        detail: text(entry.values.topic) || text(entry.values.diagnosis) || text(entry.values.title),
        when: whenLabel(date), month: date.slice(0, 7), href: `${entryLink(entry.section)}/${entry.id}`,
        monthly: Boolean(page?.monthly), shared: page?.shared,
      };
    });
    const shortCases = bundle.data.caseLogs.filter(isPsychiatryShortCase).map((entry): LogbookRow => ({
      key: `c-${entry.id}`, group: "clinical", status: entry.status as Entry["status"], title: "Short case",
      detail: entry.customFields?.psychiatryDiagnosisTitle ?? "", when: whenLabel(entry.date), month: String(entry.date ?? "").slice(0, 7),
      href: `${entryLink("short-cases")}/${entry.id}`, monthly: false,
    }));
    return [...entries, ...shortCases].sort((a, b) => b.month.localeCompare(a.month) || b.when.localeCompare(a.when));
  }, [bundle]);

  if (!studentId) return <p role="alert" className="text-sm text-terracotta">An active resident profile is required.</p>;
  if (error) return <div className={box}><p role="alert" className="text-sm text-terracotta">{error}</p><Button className="mt-3" variant="outline" onClick={() => setAttempt((value) => value + 1)}>Try again</Button></div>;
  if (!bundle) return <p role="status" className="text-sm text-helper">Loading your logbook…</p>;

  const matchesStatus = (row: LogbookRow, filter: LogbookStatus) =>
    filter === "all" || (filter === "verified" ? row.status === "verified" || row.status === "recorded" : row.status === filter);
  const inGroup = rows.filter((row) => group === "all" || row.group === group);
  const visible = inGroup.filter((row) => matchesStatus(row, status));
  const months = [...new Set(visible.map((row) => row.month))];
  const count = (filter: LogbookStatus) => inGroup.filter((row) => matchesStatus(row, filter)).length;
  const segment = (selected: boolean) => cn("min-h-9 flex-1 whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition-colors", selected ? "bg-forest text-white shadow-sm" : "text-soft-ink hover:text-forest");

  return <div className="space-y-4 pb-6">
    <Heading title="Logbook" help="Everything you have logged" />
    <div role="group" aria-label="Filter by type" className="flex gap-1 overflow-x-auto rounded-xl border border-line-soft bg-white p-1">
      {([["all", "All"], ["clinical", "Clinical"], ["academics", "Academics"], ["records", "Records"]] as const).map(([value, title]) =>
        <button key={value} type="button" aria-pressed={group === value} className={segment(group === value)} onClick={() => setGroup(value)}>{title}</button>)}
    </div>
    <div role="group" aria-label="Filter by status" className="grid grid-cols-3 gap-2">
      {([["pending", "Waiting", "text-amber-700"], ["rejected", "Returned", "text-terracotta"], ["verified", "Verified", "text-forest"]] as const).map(([value, title, tone]) => {
        const selected = status === value;
        return <button key={value} type="button" aria-pressed={selected} onClick={() => setStatus(selected ? "all" : value)}
          className={cn("rounded-2xl border px-3 py-2.5 text-left transition-colors", selected ? "border-forest bg-mist" : "border-line-soft bg-white hover:bg-mist/40")}>
          <span className={cn("block text-xl font-bold tabular-nums", tone)}>{count(value)}</span>
          <span className="block text-xs font-medium text-soft-ink">{title}</span>
        </button>;
      })}
    </div>
    {rows.length === 0 ? <div className={cn(box, "flex flex-col items-center gap-3 p-8 text-center")}>
      <p className="font-semibold text-ink">Nothing logged yet</p>
      <Button className="bg-forest text-white hover:bg-deep" onClick={() => window.dispatchEvent(new Event(MOBILE_ADD_LOG_EVENT))}><Plus className="size-4" />Add to your logbook</Button>
    </div> : visible.length === 0 ? <p role="status" className="rounded-xl bg-mist p-4 text-sm text-forest">Nothing matches these filters.</p>
      : months.map((month) => <section key={month || "undated"} className="space-y-2">
        <h2 className="px-1 text-xs font-bold uppercase tracking-[0.08em] text-helper">{month ? reportMonth(month) : "Undated"}</h2>
        <ul className="overflow-hidden rounded-2xl border border-line-soft bg-white">
          {visible.filter((row) => row.month === month).map((row) => <li key={row.key} className="border-b border-line-soft last:border-b-0">
            <Link href={row.href} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-mist/40">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-ink">{row.title}</span>
                <span className="block truncate text-sm text-helper">{[row.detail, row.when].filter(Boolean).join(" · ")}</span>
              </span>
              <Flag status={row.status} monthly={row.monthly} shared={row.shared} />
              <ChevronRight className="size-4 shrink-0 text-helper" />
            </Link>
          </li>)}
        </ul>
      </section>)}
  </div>;
}

/** The Psychiatry part of the standard student Dashboard. */
export function PsychiatryHomeSection({ mobile, renderMobileSummary }: { mobile?: boolean; renderMobileSummary?: (entries: SummaryEntry[]) => ReactNode }) {
  const user = useCurrentUser();
  const studentId = user?.studentProfileId;
  const [bundle, setBundle] = useState<{ records: Entry[]; data: ResidentData } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!studentId) return;
    const controller = new AbortController();
    const { signal } = controller;
    setBundle(null);
    setError("");
    Promise.all([
      apiGet<Entry[]>(`${endpoint}/entries`, { signal }), apiGet<ResidentData>(`/api/students/${studentId}/logs`, { signal }),
    ])
      .then(([records, data]) => { if (!signal.aborted) setBundle({ records, data }); })
      .catch(() => { if (!signal.aborted) setError("Unable to load your Psychiatry logbook."); });
    return () => controller.abort();
  }, [studentId, attempt]);

  if (!studentId) return null;
  if (error) return <>{renderMobileSummary?.([])}<div className={box}><p role="alert" className="text-sm text-terracotta">{error}</p><Button className="mt-3" variant="outline" onClick={() => setAttempt((value) => value + 1)}>Try again</Button></div></>;
  if (!bundle) return <>{renderMobileSummary?.([])}<p role="status" className="text-sm text-helper">Loading your Psychiatry logbook…</p></>;
  return <>
    {renderMobileSummary?.(psychHomeQueueEntries(bundle))}
    <section aria-label="Psychiatry logbook" className="space-y-6"><HomePage data={bundle.data} records={bundle.records} embedded mobile={mobile} /></section>
  </>;
}

function psychHomeQueueEntries({ records, data }: { records: Entry[]; data: ResidentData }): SummaryEntry[] {
  const isActionable = (status: string) => status === "pending" || status === "rejected";
  const entries = records.filter((row) => row.own && isActionable(row.status)).map((row) => {
    const page = psychiatryPages[row.section];
    const date = entryDate(row) || (row.month ? `${row.month}-01` : "");
    return {
      number: row.id, date, type: page.title, title: entryTitle(row, page), status: row.status,
      timestamp: Date.parse(date), supervisorName: row.consultantName ?? row.reviewerName,
      href: page.monthly && page.monthly !== "signoff" ? monthlyEntryLink(row) : `${entryLink(row.section)}/${row.id}`,
    };
  });
  const shortCases = data.caseLogs.filter((row) => isPsychiatryShortCase(row) && isActionable(row.status)).map((row) => ({
    number: row.id, date: row.date, type: "Short case", title: row.diagnosisFinal || "Short case", status: row.status,
    timestamp: Date.parse(row.date), supervisorName: row.supervisorName,
    href: row.status === "rejected" ? `${SHORT_CASES_PATH}/${row.id}/edit` : SHORT_CASES_PATH,
  }));
  return [...entries, ...shortCases].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

// The app's phone dialog style already sizes this to the screen; the body scrolls, the actions stay put.
const reviewDialogClass = "fp-psychiatry-review-sheet max-w-3xl grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-hidden border-line-soft bg-white";

/** Mon YYYY for a month, DD/MM/YYYY for a date. */
function whenLabel(value: unknown) {
  if (typeof value !== "string") return "";
  return /^\d{4}-\d{2}$/.test(value) ? reportMonth(value) : reportDate(value);
}

/** One compact, fully tappable row in the Pending verification list. */
function QueueRow({ title, who, when, status, action, disabled, onOpen }: {
  title: string; who: string; when: string; status?: ReactNode; action: string; disabled?: boolean; onOpen: (trigger: HTMLButtonElement) => void;
}) {
  return <button type="button" disabled={disabled} onClick={(event) => onOpen(event.currentTarget)} aria-label={`${action}: ${title}, ${who}`}
    className="fp-card fp-review-list-item flex min-h-16 w-full items-center gap-3 rounded-2xl border border-line-soft bg-white px-4 py-3 text-left shadow-sm transition-colors hover:bg-mist/40 disabled:opacity-60">
    <span className="fp-review-list-copy min-w-0 flex-1">
      <span className="block truncate font-semibold text-ink">{title}</span>
      <span className="block truncate text-sm text-helper">{[who, when].filter(Boolean).join(" · ")}</span>
    </span>
    {status}
    <span className="hidden text-sm font-semibold text-forest sm:inline">{action}</span>
    <ChevronRight className="size-4 shrink-0 text-helper" />
  </button>;
}

export function PsychiatryReviewPage({ embedded = false }: { embedded?: boolean } = {}) {
  const user = useCurrentUser();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [error, setError] = useState("");
  const [comment, setComment] = useState("");
  const [rating, setRating] = useState<PsychiatryReviewRating>("met");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const queue = useRef<HTMLDivElement | null>(null);
  const reviewsController = useRef<AbortController | null>(null);
  // Short cases are stored with case logs and use the case-log review, but they wait in this same list.
  const [shortCases, setShortCases] = useState<ShortCaseReview[]>([]);
  const [selectedShort, setSelectedShort] = useState<ShortCaseReview | null>(null);
  const loadReviews = useCallback(async () => {
    reviewsController.current?.abort();
    const controller = new AbortController();
    reviewsController.current = controller;
    setError("");
    setRows(null);
    try {
      const [result, queue] = await Promise.all([
        apiGet<Entry[]>(`${endpoint}/reviews${history ? "?view=history" : ""}`, { signal: controller.signal }),
        history || !user?.id ? Promise.resolve(null)
          : apiGet<{ pendingReviews?: ShortCaseReview[] }>(`/api/professors/${user.id}/review-queue`, { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      setShortCases((queue?.pendingReviews ?? []).filter((item) => item.takesRating === true && item.status === "pending"));
      setRows(result);
    } catch {
      if (!controller.signal.aborted) setError("Unable to load entries waiting for verification.");
    }
  }, [history, user?.id]);
  useEffect(() => {
    void loadReviews();
    return () => reviewsController.current?.abort();
  }, [loadReviews]);
  const reviewPage = selected && psychiatryPages[selected.section];
  async function review(status: "verified" | "rejected") {
    if (!selected || busy) return;
    const takesRating = psychiatryEntryTakesRating(selected.section, selected.values);
    const issue = psychiatryReviewIssue({ status, rating: takesRating ? rating : null, remark: comment, takesRating });
    if (issue) { setError(issue); return; }
    setBusy(true);
    setError("");
    try {
      await apiPatch(`${endpoint}/reviews/${selected.id}`, { status, comment, ...(takesRating && status === "verified" ? { reviewRating: rating } : {}), revision: selected.revision });
      setRows((current) => current?.filter((row) => row.id !== selected.id) ?? []);
      setSelected(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Unable to review this entry."); }
    finally { setBusy(false); }
  }
  const openReview = (row: Entry, trigger: HTMLButtonElement) => {
    reviewTrigger.current = trigger;
    setError("");
    setComment("");
    setRating("met");
    setSelected(row);
  };
  const openShortCase = (item: ShortCaseReview, trigger: HTMLButtonElement) => {
    reviewTrigger.current = trigger;
    setError("");
    setComment("");
    setRating("met");
    setSelectedShort(item);
  };
  async function reviewShortCase(status: "verified" | "rejected") {
    if (!selectedShort || busy) return;
    const issue = psychiatryReviewIssue({ status, rating: rating, remark: comment, takesRating: true });
    if (issue) { setError(issue); return; }
    setBusy(true);
    setError("");
    try {
      await apiPatch(`/api/logs/case/${selectedShort.dbId}/review`, { status, comments: comment, ...(status === "verified" ? { reviewRating: rating } : {}) });
      setShortCases((current) => current.filter((item) => item.dbId !== selectedShort.dbId));
      setSelectedShort(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Unable to review this short case."); }
    finally { setBusy(false); }
  }
  // One list, oldest first, so nothing waits behind newer entries.
  const listed: Array<{ kind: "entry"; row: Entry; when: string } | { kind: "short"; item: ShortCaseReview; when: string }> = [
    ...(rows ?? []).map((row) => ({ kind: "entry" as const, row, when: String(row.month ?? row.values.month ?? row.values.date ?? row.values.admittedAt ?? "") })),
    ...(history ? [] : shortCases).map((item) => ({ kind: "short" as const, item, when: item.date ?? "" })),
  ].sort((a, b) => history ? b.when.localeCompare(a.when) : a.when.localeCompare(b.when));
  return <div className="fp-faculty-review fp-psychiatry-review space-y-5" ref={queue} tabIndex={-1}>{!embedded && <Heading title="Pending verification" help="Faculty & HOD review" />}
    {user?.role === "hod" && <UnitChiefsPanel />}
    {error && !selected && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-terracotta-border bg-terracotta-soft p-3.5 text-sm text-terracotta"><span>{error}</span>{!rows && <Button type="button" variant="outline" size="sm" onClick={() => void loadReviews()}>Retry</Button>}</div>}
    <div className="fp-psychiatry-review-switch inline-flex rounded-xl border border-line-soft bg-white p-1">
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
    {rows && listed.length === 0 && <p className={cn(box, "fp-card text-sm text-helper")}>{history ? "No review history yet." : "Nothing is waiting for verification."}</p>}
    {rows && listed.length > 0 && <ul className="fp-review-list space-y-2">{listed.map((listing) => {
      if (listing.kind === "short") {
        const item = listing.item;
        return <li key={`short-${item.dbId}`}>
          <QueueRow title="Short case" who={item.studentName} when={whenLabel(item.date)} disabled={busy} action="Review"
            onOpen={(trigger) => openShortCase(item, trigger)} />
        </li>;
      }
      const row = listing.row;
      const page = psychiatryPages[row.section];
      return <li key={row.id}>
        <QueueRow title={row.section === "a_sem" ? psychiatrySessionType(row.values) : page?.title ?? ""} who={row.residentName ?? ""} when={whenLabel(row.month ?? row.values.month ?? row.values.date ?? row.values.admittedAt)}
          status={history ? <Flag fresh status={row.status} monthly={Boolean(page?.monthly)} shared={page?.shared} /> : null}
          disabled={busy} action={history ? "Open" : "Review"} onOpen={(trigger) => openReview(row, trigger)} />
      </li>;
    })}</ul>}
    <Dialog open={Boolean(selected && reviewPage)} onOpenChange={(open) => { if (!open && !busy) setSelected(null); }}>
      <DialogContent className={reviewDialogClass} onCloseAutoFocus={(event) => {
        event.preventDefault();
        (reviewTrigger.current?.isConnected ? reviewTrigger.current : queue.current)?.focus();
      }}>
        <DialogTitle className="font-display text-xl text-ink">{history ? "Review history" : "Review Psychiatry entry"}</DialogTitle>
        <DialogDescription className="text-sm text-helper">{selected?.residentName}{reviewPage && ` · ${reviewPage.title}`}</DialogDescription>
        {selected && reviewPage && <div className="fp-review-submission min-w-0 overflow-y-auto pr-1"><EntryDetails entry={selected} page={reviewPage} inReview /></div>}
        {reviewPage && (history ? <div className="fp-psychiatry-review-footer border-t border-line-soft pt-3"><Button variant="outline" className="fp-btn fp-btn--ghost border-line-soft text-forest hover:bg-mist" onClick={() => setSelected(null)}>Close</Button></div> : <div className="fp-psychiatry-review-footer space-y-3 border-t border-line-soft pt-4">
          {error && <p role="alert" className="text-sm text-terracotta">{error}</p>}
          {selected && <ReviewRatingFields takesRating={psychiatryEntryTakesRating(selected.section, selected.values)} rating={rating}
            onRatingChange={setRating} remark={comment} onRemarkChange={setComment} disabled={busy} />}
          <div className="fp-review-actions psychiatry-review-actions grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button className="fp-btn bg-forest text-white hover:bg-deep" disabled={busy} onClick={() => void review("verified")}>{reviewPage.monthly ? "Sign month" : "Verify"}</Button>
            <Button disabled={busy} variant="outline" className="fp-btn fp-btn--ghost border-terracotta-border text-terracotta hover:bg-terracotta-soft" onClick={() => void review("rejected")}>Return</Button>
          </div>
        </div>)}
      </DialogContent>
    </Dialog>
    <Dialog open={Boolean(selectedShort)} onOpenChange={(open) => { if (!open && !busy) setSelectedShort(null); }}>
      <DialogContent className={reviewDialogClass} onCloseAutoFocus={(event) => {
        event.preventDefault();
        (reviewTrigger.current?.isConnected ? reviewTrigger.current : queue.current)?.focus();
      }}>
        <DialogTitle className="font-display text-xl text-ink">Review short case</DialogTitle>
        <DialogDescription className="text-sm text-helper">{selectedShort?.studentName} · {whenLabel(selectedShort?.date)}</DialogDescription>
        {selectedShort && <div className="min-w-0 overflow-y-auto pr-1"><ShortCaseDetails item={selectedShort} /></div>}
        <div className="space-y-3 border-t border-line-soft pt-4">
          {error && <p role="alert" className="text-sm text-terracotta">{error}</p>}
          <ReviewRatingFields takesRating rating={rating} onRatingChange={setRating} remark={comment} onRemarkChange={setComment} disabled={busy} />
          <div className="psychiatry-review-actions grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button className="bg-forest text-white hover:bg-deep" disabled={busy} onClick={() => void reviewShortCase("verified")}>Verify</Button>
            <Button disabled={busy} variant="outline" className="border-terracotta-border text-terracotta hover:bg-terracotta-soft" onClick={() => void reviewShortCase("rejected")}>Return</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

const chipText = (raw?: string) => raw ? raw.split(",").map((item) => item.trim()).filter(Boolean).map(psychiatryActivityLabel).join(", ") : "";

/** The short case's own fields. The queue row is a summary, so the full record is read when it opens. */
function ShortCaseDetails({ item }: { item: ShortCaseReview }) {
  const [record, setRecord] = useState<ResidentData["caseLogs"][number] & { learningPoints?: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<ResidentData>(`/api/students/${item.studentId}/logs`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setRecord(data.caseLogs.find((entry) => entry.id === item.dbId) ?? null); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [item.dbId, item.studentId]);
  if (failed) return <p role="alert" className="text-sm text-terracotta">Unable to load this short case. Close and try again.</p>;
  if (!record) return <p role="status" className="text-sm text-helper">Loading short case…</p>;
  const fields: Array<[string, string | undefined]> = [
    ["Diagnosis", record.diagnosisFinal], ["Date", reportDate(record.date)],
    ["Age / sex", [record.patientAge, record.patientGender].filter(Boolean).join(" / ")],
    ["Seen in", record.customFields?.psychiatrySeenIn], ["Unit", record.customFields?.psychiatryUnit],
    ["Medical diagnosis", record.customFields?.psychiatryMedicalDiagnosis],
    ["Tags", chipText(record.customFields?.psychiatryTags)], ["What you did", chipText(record.customFields?.psychiatryActivities)],
    ["Management / learning outcome", record.learningPoints],
  ];
  return <dl className="grid gap-3 sm:grid-cols-2">{fields.filter(([, value]) => value).map(([label, value]) => <div key={label} className="min-w-0">
    <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-helper">{label}</dt>
    <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{value}</dd>
  </div>)}</dl>;
}

/** A short case as the review queue returns it. */
type ShortCaseReview = { dbId: number; studentId: number; studentName: string; date?: string; status: string; takesRating?: boolean; [key: string]: unknown };
