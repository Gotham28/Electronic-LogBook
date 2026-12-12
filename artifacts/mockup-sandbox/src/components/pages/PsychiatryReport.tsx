import type { ReactNode } from "react";
import {
  PSYCHIATRY_REVIEW_RATING_LABELS, psychiatryActivityLabel, psychiatryDiagnosisLabel, psychiatryOtherPrefix,
  psychiatryPresentedByMe, psychiatrySessionTitle, psychiatrySessionType, isPsychiatryShortCase, type PsychiatryReviewRating,
} from "@workspace/api-zod";

// The printable Psychiatry logbook: a cover, one section per page, signatures at the end.
// Exam marks and appraisals are never part of it. Empty sections are left out, and no status
// word ("Recorded", "Verified") is printed: a verified entry shows who verified it.

type Diagnosis = { code: string; title: string; uri: string };
type Value = string | string[] | Diagnosis | undefined;
type DiagnosisRow = {
  diagnosis: Diagnosis; additionalDiagnoses?: Diagnosis[]; medical?: string; count?: number; visit?: string;
  tags?: string[]; activities?: string[]; outcome?: string; department?: string; icu?: string;
};
export type ReportEntry = {
  id: number; section: string; values: Record<string, Value>; diagnosisRows?: DiagnosisRow[]; month?: string;
  status: string; reviewNote?: string | null; reviewRating?: PsychiatryReviewRating | null; reviewedAt?: string | null;
  own?: boolean; coPresenter?: boolean; residentName?: string;
  reviewerName?: string; consultantName?: string;
  attendeeNames?: string[]; facultyAttendeeNames?: string[]; pgAttendeeNames?: string[];
};
export type ReportShortCase = {
  id: number; category: string; status: string; customFields?: Record<string, string>; date: string;
  patientAge: string; patientGender: string; diagnosisFinal: string; supervisorName?: string;
  managementPlan?: string; learningPoints?: string;
  reviewRating?: PsychiatryReviewRating | null; facultyRemarks?: string | null; reviewedAt?: string | null;
};
export type ReportPostingRow = { id: number; ward: string; startDate: string; endDate: string; supervisorName: string | null; status: string };
export type ReportThesis = { protocolStatus: string; midTermStatus: string; finalSubmissionStatus: string; iecClearanceDate: string | null };
export type ReportProfile = { name?: string; registrationNumber?: string | null; joiningYear?: string | null; mentorName?: string | null;
  dateOfJoining?: string | null; collegeName?: string | null; departmentName: string };

const pad = (value: number) => String(value).padStart(2, "0");
/** DD/MM/YYYY, from a YYYY-MM-DD (or ISO) date. */
export function reportDate(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Mon YYYY, from YYYY-MM. */
export function reportMonth(value: unknown) {
  if (typeof value !== "string") return "";
  const match = /^(\d{4})-(\d{2})/.exec(value);
  return match ? `${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}` : value;
}
const text = (value: unknown): string => {
  if (Array.isArray(value)) return value.map((item) => typeof item === "string" ? psychiatryActivityLabel(item) : String(item)).join(", ");
  if (value && typeof value === "object" && "title" in value) return psychiatryDiagnosisLabel(value as Diagnosis);
  if (typeof value === "string") return value.startsWith(psychiatryOtherPrefix) ? psychiatryActivityLabel(value) : value;
  if (typeof value === "number") return String(value);
  return "";
};
const chips = (raw?: string) => raw ? raw.split(",").map((item) => item.trim()).filter(Boolean).map(psychiatryActivityLabel).join(", ") : "";
const diagnosisCode = (row: DiagnosisRow) => [row.diagnosis, ...(row.additionalDiagnoses ?? [])].map((item) => item?.code).filter(Boolean).join("; ");
const diagnosisTitle = (row: DiagnosisRow) => [row.diagnosis, ...(row.additionalDiagnoses ?? [])].map((item) => item?.title).filter(Boolean).join("; ");
const ratingLabel = (rating?: PsychiatryReviewRating | null) => rating ? PSYCHIATRY_REVIEW_RATING_LABELS[rating] : "";
const isVerified = (status: string) => status === "verified" || status === "recorded";
/** Who signed, or that it still waits. Never the word "Recorded". */
const signature = (status: string, name?: string | null) => isVerified(status) ? (name ?? "") : status === "pending" ? "Awaiting verification" : "";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="psy-report-section" aria-label={title}><h2 className="psy-report-h2">{title}</h2>{children}</section>;
}

function Grid({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return <table className="psy-report-table"><thead><tr>{head.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map((cells, index) => <tr key={index}>{cells.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody></table>;
}

function Remark({ note }: { note?: string | null }) {
  return note ? <p className="psy-report-remark"><strong>Remark:</strong> {note}</p> : null;
}

function Fields({ fields }: { fields: Array<[string, unknown]> }) {
  const shown = fields.map(([label, value]) => [label, text(value)] as const).filter(([, value]) => value);
  return <dl className="psy-report-fields">{shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

type MonthlyColumn = "fresh-review" | "count" | "medical" | "department" | "tags" | "rating";
function MonthlyTable({ entries, columns }: { entries: ReportEntry[]; columns: MonthlyColumn[] }) {
  const sorted = [...entries].sort((a, b) => String(a.month ?? a.values.month ?? "").localeCompare(String(b.month ?? b.values.month ?? "")));
  const head = ["Month", "ICD-11", "Diagnosis",
    ...(columns.includes("medical") ? ["Medical diagnosis"] : []),
    ...(columns.includes("department") ? ["Department referred"] : []),
    ...(columns.includes("fresh-review") ? ["Fresh", "Review"] : []),
    ...(columns.includes("count") ? ["No."] : []),
    ...(columns.includes("tags") ? ["Tags"] : []),
    columns.includes("rating") ? "Faculty / rating" : "Faculty"];
  return <table className="psy-report-table"><thead><tr>{head.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
    {sorted.map((entry) => {
      // Fresh and review visits for the same diagnosis are one line, with two counts.
      const grouped = new Map<string, { row: DiagnosisRow; fresh: number; review: number; total: number }>();
      for (const row of entry.diagnosisRows ?? []) {
        const key = columns.includes("fresh-review")
          ? [diagnosisCode(row), (row.tags ?? []).join(","), row.medical ?? ""].join("|")
          : `${grouped.size}`;
        const current = grouped.get(key) ?? { row, fresh: 0, review: 0, total: 0 };
        const count = row.count ?? 0;
        if (row.visit === "Review") current.review += count; else current.fresh += count;
        current.total += count;
        grouped.set(key, current);
      }
      const lines = [...grouped.values()];
      const sign = <>{signature(entry.status, entry.consultantName ?? entry.reviewerName)}
        {columns.includes("rating") && entry.reviewRating && <span className="psy-report-rating">{ratingLabel(entry.reviewRating)}</span>}</>;
      return <tbody key={entry.id} className="psy-report-month">
        {lines.map(({ row, fresh, review, total }, index) => <tr key={index}>
          {index === 0 && <td rowSpan={lines.length}>{reportMonth(entry.month ?? entry.values.month)}</td>}
          <td>{diagnosisCode(row)}</td>
          <td>{diagnosisTitle(row)}</td>
          {columns.includes("medical") && <td>{row.medical ?? ""}</td>}
          {columns.includes("department") && <td>{[row.department, row.icu].filter(Boolean).join(" · ")}</td>}
          {columns.includes("fresh-review") && <><td>{fresh || ""}</td><td>{review || ""}</td></>}
          {columns.includes("count") && <td>{total}</td>}
          {columns.includes("tags") && <td>{text(row.tags)}</td>}
          {index === 0 && <td rowSpan={lines.length}>{sign}</td>}
        </tr>)}
        {entry.reviewNote && <tr><td colSpan={head.length}><Remark note={entry.reviewNote} /></td></tr>}
      </tbody>;
    })}
  </table>;
}

function SessionSection({ title, presented, attended, topicLabel, journal, rated }: {
  title: string; presented: ReportEntry[]; attended: ReportEntry[]; topicLabel: string; journal?: boolean; rated: boolean;
}) {
  if (!presented.length && !attended.length) return null;
  return <Section title={title}>
    {presented.length > 0 && <>
      <h3 className="psy-report-h3">Presented</h3>
      <table className="psy-report-table"><thead><tr>
        {["No.", "Date", topicLabel, ...(journal ? ["Journal and year"] : []), "Moderator", "Faculty attended", "PGs attended", ...(rated ? ["Rating"] : [])].map((label) => <th key={label} scope="col">{label}</th>)}
      </tr></thead>
        {presented.map((entry, index) => {
          const span = 6 + Number(Boolean(journal)) + Number(rated);
          return <tbody key={entry.id} className="psy-report-month"><tr>
            <td>{index + 1}</td><td>{reportDate(entry.values.date)}</td>
            <td>{psychiatrySessionTitle(entry.values) ?? text(entry.values.topic)}{entry.coPresenter && entry.residentName ? ` (with ${entry.residentName})` : ""}</td>
            {journal && <td>{text(entry.values.journal)}</td>}
            <td>{signature(entry.status, entry.reviewerName)}</td>
            <td>{text(entry.facultyAttendeeNames)}</td><td>{text(entry.pgAttendeeNames ?? entry.attendeeNames)}</td>
            {rated && <td>{ratingLabel(entry.reviewRating)}</td>}
          </tr>
            {(entry.values.discussion || entry.reviewNote) && <tr><td colSpan={span}>
              {entry.values.discussion && <p><strong>Discussion points:</strong> {text(entry.values.discussion)}</p>}
              <Remark note={entry.reviewNote} />
            </td></tr>}
          </tbody>;
        })}
      </table>
    </>}
    {attended.length > 0 && <>
      <h3 className="psy-report-h3">Attended</h3>
      <Grid head={["No.", "Date", topicLabel, "Moderator"]} rows={attended.map((entry, index) => [
        index + 1, reportDate(entry.values.date), psychiatrySessionTitle(entry.values) ?? text(entry.values.topic), entry.reviewerName ?? "",
      ])} />
    </>}
  </Section>;
}

export function PsychiatryReport({ profile, records, shortCases, postings, postingName, thesis }: {
  profile: ReportProfile; records: ReportEntry[]; shortCases: ReportShortCase[];
  postings: ReportPostingRow[]; postingName: (ward: string) => string; thesis: ReportThesis | null;
}) {
  const valid = records.filter((row) => row.status !== "draft" && row.status !== "rejected");
  const of = (section: string) => valid.filter((row) => row.section === section);
  const short = shortCases.filter((row) => isPsychiatryShortCase(row) && row.status !== "rejected" && row.status !== "draft");
  const presentedIn = (rows: ReportEntry[]) => rows.filter((row) => psychiatryPresentedByMe({ ...row, values: row.values as Record<string, unknown> }));
  const attendedIn = (rows: ReportEntry[]) => rows.filter((row) => !row.own && !row.coPresenter);
  const seminars = of("a_sem").filter((row) => psychiatrySessionType(row.values as Record<string, unknown>) === "Seminar");
  const lectures = of("a_sem").filter((row) => psychiatrySessionType(row.values as Record<string, unknown>) === "Lecture");
  const rowsTotal = (section: string) => of(section).flatMap((row) => row.diagnosisRows ?? []).reduce((sum, row) => sum + (row.count ?? 0), 0);
  const thesisState = thesis ? thesis.finalSubmissionStatus === "approved" ? "Final submission approved" : thesis.midTermStatus === "approved" ? "Mid-term approved"
    : thesis.iecClearanceDate ? "IEC clearance recorded" : `Protocol ${thesis.protocolStatus}` : "";
  // Counts of work logged. These are tallies of what the resident did, not targets.
  const counts: Array<[string, number]> = ([
    ["OPD cases (fresh + review)", rowsTotal("opd")], ["Ward cases", rowsTotal("ward")], ["Consultation liaison cases", rowsTotal("cl")],
    ["Psychiatric emergencies", rowsTotal("emer")], ["Long cases", of("long").length], ["Short cases", short.length],
    ["Clinical psychology interventions", of("psy-intervention").length], ["Clinical psychology assessments", of("psy-assessment").length],
    ["Procedures", of("proc").length], ["Community outreach programmes", of("comm").length],
    ["Case presentations presented", presentedIn(of("a_cp")).length], ["Seminars presented", presentedIn(seminars).length],
    ["Journal clubs presented", presentedIn(of("a_jc")).length], ["Lectures", lectures.length],
    ["UG teaching sessions", presentedIn(of("a_ug")).length], ["Intern training sessions", of("a_intern").filter((row) => row.own).length],
    ["CME / conferences", of("a_cme").length], ["Other research projects", of("research").length], ["Other achievements", of("ach").length],
  ] as Array<[string, number]>).filter(([, value]) => value > 0);
  const header = `${profile.collegeName ? `${profile.collegeName} · ` : ""}Department of ${profile.departmentName} — ${profile.name ?? ""}${profile.registrationNumber ? ` (${profile.registrationNumber})` : ""}`;

  const cl = of("cl"), emer = of("emer"), long = of("long"), interventions = of("psy-intervention"), assessments = of("psy-assessment");
  const proc = of("proc"), comm = of("comm"), ug = of("a_ug"), intern = of("a_intern"), cme = of("a_cme");
  const thesisRows = of("thesis"), research = of("research"), ach = of("ach"), remarks = of("rem");

  return <div className="psy-report">
    <style>{reportCss(header)}</style>
    <div className="psy-report-cover">
      {profile.collegeName && <p className="psy-report-college">{profile.collegeName}</p>}
      <p className="psy-report-dept">Department of {profile.departmentName}</p>
      <h1 className="psy-report-title">Postgraduate Logbook</h1>
      <Fields fields={[["Name", profile.name], ["Reg. No.", profile.registrationNumber], ["Batch", profile.joiningYear], ["Guide", profile.mentorName],
        ["Date of joining", reportDate(profile.dateOfJoining)]]} />
      {counts.length > 0 && <>
        <h2 className="psy-report-h3">Work logged</h2>
        <dl className="psy-report-counts">{counts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </>}
    </div>

    {of("opd").length > 0 && <Section title="OPD log"><MonthlyTable entries={of("opd")} columns={["fresh-review", "tags"]} /></Section>}
    {of("ward").length > 0 && <Section title="Ward log"><MonthlyTable entries={of("ward")} columns={["count", "tags"]} /></Section>}
    {cl.length > 0 && <Section title="Consultation liaison"><MonthlyTable entries={cl} columns={["medical", "department", "count"]} /></Section>}
    {emer.length > 0 && <Section title="Psychiatric emergencies"><MonthlyTable entries={emer} columns={["medical", "department", "count", "rating"]} /></Section>}

    {long.length > 0 && <Section title="Long cases">{long.map((entry, index) => <article key={entry.id} className="psy-report-box">
      <h3 className="psy-report-h3">{index + 1}. {text(entry.values.diagnosis)}</h3>
      <Fields fields={[["Admission", reportDate(entry.values.admittedAt) || reportMonth(entry.values.month)], ["Discharge", reportDate(entry.values.dischargedAt)],
        ["Unit", entry.values.unit], ["Age / Sex", [text(entry.values.age), text(entry.values.sex)].filter(Boolean).join(" / ")],
        ["Medical diagnosis", entry.values.medicalDiagnosis], ["Tags", entry.values.tags], ["Brief history and key MSE findings", entry.values.history],
        ["What you did", entry.values.activities], ["Scales / tests administered", entry.values.scales], ["Management / learning outcome", entry.values.outcome]]} />
      <p className="psy-report-sign">{[signature(entry.status, entry.consultantName ?? entry.reviewerName), ratingLabel(entry.reviewRating), reportDate(entry.reviewedAt ?? undefined)].filter(Boolean).join(" · ")}</p>
      <Remark note={entry.reviewNote} />
    </article>)}</Section>}

    {short.length > 0 && <Section title="Short cases">{short.map((entry, index) => <article key={entry.id} className="psy-report-box">
      <h3 className="psy-report-h3">{index + 1}. {entry.diagnosisFinal}</h3>
      <Fields fields={[["Date", reportDate(entry.date)], ["Unit", entry.customFields?.psychiatryUnit], ["Age / Sex", [entry.patientAge, entry.patientGender].filter(Boolean).join(" / ")],
        ["Seen in", entry.customFields?.psychiatrySeenIn], ["Medical diagnosis", entry.customFields?.psychiatryMedicalDiagnosis],
        ["Tags", chips(entry.customFields?.psychiatryTags)], ["What you did", chips(entry.customFields?.psychiatryActivities)],
        ["Management plan (earlier entry)", entry.managementPlan], ["Management / learning outcome", entry.learningPoints]]} />
      <p className="psy-report-sign">{[signature(entry.status, entry.customFields?.psychiatryConsultantName ?? entry.supervisorName), ratingLabel(entry.reviewRating), reportDate(entry.reviewedAt ?? undefined)].filter(Boolean).join(" · ")}</p>
      <Remark note={entry.facultyRemarks} />
    </article>)}</Section>}

    {(interventions.length > 0 || assessments.length > 0) && <Section title="Clinical psychology">
      {interventions.length > 0 && <><h3 className="psy-report-h3">Interventions</h3>
        <Grid head={["Month", "Intervention", "Observed / performed"]} rows={interventions.map((row) => [reportMonth(row.values.month), text(row.values.name), text(row.values.role)])} /></>}
      {assessments.length > 0 && <><h3 className="psy-report-h3">Assessments</h3>
        <Grid head={["Month", "Assessment", "Observed / performed"]} rows={assessments.map((row) => [reportMonth(row.values.month), text(row.values.name), text(row.values.role)])} /></>}
    </Section>}

    {proc.length > 0 && <Section title="Procedures"><Grid head={["Month", "Procedure", "Role"]} rows={proc.map((row) => [reportMonth(row.values.month), text(row.values.name), text(row.values.role)])} /></Section>}
    {comm.length > 0 && <Section title="Community outreach programmes"><Grid head={["Date", "Activity", "Location", "PGs attended"]}
      rows={comm.map((row) => [reportDate(row.values.date), text(row.values.activity), text(row.values.location), text(row.attendeeNames)])} /></Section>}

    <SessionSection title="Case presentations" presented={presentedIn(of("a_cp"))} attended={attendedIn(of("a_cp"))} topicLabel="Diagnosis / topic" rated />
    <SessionSection title="Seminars" presented={presentedIn(seminars)} attended={attendedIn(seminars)} topicLabel="Topic" rated />
    <SessionSection title="Journal clubs" presented={presentedIn(of("a_jc"))} attended={attendedIn(of("a_jc"))} topicLabel="Article title" journal rated />
    {lectures.length > 0 && <Section title="Lectures"><Grid head={["No.", "Date", "Topic", "Faculty"]}
      rows={lectures.map((row, index) => [index + 1, reportDate(row.values.date), text(row.values.topic), row.reviewerName ?? ""])} /></Section>}
    {presentedIn(ug).length > 0 && <Section title="UG teaching"><Grid head={["No.", "Date", "Topic", "Rating"]}
      rows={presentedIn(ug).map((row, index) => [index + 1, reportDate(row.values.date), <>{text(row.values.topic)}<Remark note={row.reviewNote} /></>, ratingLabel(row.reviewRating)])} /></Section>}
    {intern.length > 0 && <Section title="Intern training"><Grid head={["No.", "Date", "Topic", "Faculty attended", "Verified by"]}
      rows={intern.map((row, index) => [index + 1, reportDate(row.values.date), text(row.values.topic), text(row.facultyAttendeeNames), signature(row.status, row.reviewerName)])} /></Section>}
    {cme.length > 0 && <Section title="CME & conferences"><Grid head={["Date", "Name and venue", "Role"]}
      rows={cme.map((row) => [reportDate(row.values.date), text(row.values.topic), text(row.values.role) || (row.own ? "" : "Attended")])} /></Section>}

    {(thesis || thesisRows.length > 0) && <Section title="Thesis">
      {thesisState && <Fields fields={[["Status", thesisState]]} />}
      {thesisRows.length > 0 && <Grid head={["Date", "Discussed with", "What was discussed", "Next step"]}
        rows={thesisRows.map((row) => [reportDate(row.values.date), row.consultantName ?? row.reviewerName ?? "", text(row.values.discussion), text(row.values.nextStep)])} />}
    </Section>}
    {research.length > 0 && <Section title="Other research"><Grid head={["Title", "Role", "Status"]}
      rows={research.map((row) => [text(row.values.topic), text(row.values.role), text(row.values.projectStatus)])} /></Section>}
    {ach.length > 0 && <Section title="Other achievements"><Grid head={["Date", "Achievement"]} rows={ach.map((row) => [reportDate(row.values.date), text(row.values.name)])} /></Section>}
    {postings.length > 0 && <Section title="Postings"><Grid head={["Posting", "From – to", "Consultant"]}
      rows={postings.map((row) => [postingName(row.ward), `${reportDate(row.startDate)} – ${reportDate(row.endDate)}`, row.supervisorName ?? ""])} /></Section>}
    {remarks.length > 0 && <Section title="Remarks"><Grid head={["Date", "Remark"]} rows={remarks.map((row) => [reportDate(row.values.date), text(row.values.remark)])} /></Section>}

    <Section title="Certification">
      <div className="psy-report-signatures">
        {["Guide", "Head of Department", "Principal", "External sponsor (if required)"].map((role) => <div key={role}><span />{role}</div>)}
      </div>
    </Section>
  </div>;
}

function cssString(value: string) {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ")}"`;
}

function reportCss(header: string) {
  return `
.psy-report { color: var(--gothos-ink, #1f2a24); font-size: 13px; line-height: 1.45; }
.psy-report-cover { border: 1px solid var(--color-line-soft, #dfe6e1); border-radius: 16px; background: #fff; padding: 28px; }
.psy-report-college { font-weight: 700; font-size: 15px; text-transform: uppercase; letter-spacing: .06em; margin: 0; }
.psy-report-dept { margin: 2px 0 0; font-size: 14px; }
.psy-report-title { font-size: 24px; font-weight: 700; margin: 14px 0 18px; }
.psy-report-section { margin-top: 28px; }
.psy-report-h2 { font-size: 17px; font-weight: 700; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 2px solid var(--gothos-forest, #2f5d46); }
.psy-report-h3 { font-size: 13px; font-weight: 700; margin: 14px 0 6px; }
.psy-report-table { width: 100%; border-collapse: collapse; background: #fff; }
.psy-report-table th, .psy-report-table td { border: 1px solid #cfd8d2; padding: 5px 7px; text-align: left; vertical-align: top; }
.psy-report-table th { background: #eef3ef; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
.psy-report-table thead { display: table-header-group; }
.psy-report-month { break-inside: avoid; }
.psy-report-rating { display: block; font-size: 11px; font-weight: 600; margin-top: 2px; }
.psy-report-remark { margin: 4px 0 0; font-size: 12px; }
.psy-report-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 18px; margin: 0; }
.psy-report-fields dt, .psy-report-counts dt { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: #5b6b62; }
.psy-report-fields dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.psy-report-counts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 24px; margin: 0; }
.psy-report-counts > div { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; border-bottom: 1px solid #e5ebe7; }
.psy-report-counts dt { text-transform: none; letter-spacing: 0; font-size: 12px; font-weight: 500; color: inherit; }
.psy-report-counts dd { margin: 0; font-weight: 700; }
.psy-report-box { border: 1px solid #cfd8d2; border-radius: 10px; background: #fff; padding: 12px 14px; margin-bottom: 10px; break-inside: avoid; }
.psy-report-box .psy-report-h3 { margin-top: 0; }
.psy-report-sign { margin: 8px 0 0; padding-top: 6px; border-top: 1px dashed #cfd8d2; font-size: 12px; font-weight: 600; }
.psy-report-signatures { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 48px 40px; margin-top: 56px; }
.psy-report-signatures > div { display: flex; flex-direction: column; gap: 6px; font-weight: 600; }
.psy-report-signatures span { display: block; border-bottom: 1px solid #1f2a24; height: 36px; }
@media (max-width: 640px) {
  .psy-report-fields, .psy-report-counts, .psy-report-signatures { grid-template-columns: minmax(0, 1fr); }
  .psy-report-section { overflow-x: auto; }
}
@media print {
  @page {
    size: A4 portrait; margin: 18mm 14mm 16mm;
    @top-left { content: ${cssString(header)}; font-size: 8pt; color: #555; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 8pt; color: #555; }
  }
  /* The app frame is a fixed-height box that scrolls inside itself, so printing it would capture one
     screenful with a scroll bar. Print only the report: unwrap every element that contains it and
     hide everything else, so the whole report flows across as many pages as it needs. */
  html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; background: #fff !important; }
  body *:has(.psy-report) {
    display: block !important; position: static !important; height: auto !important; min-height: 0 !important;
    max-height: none !important; width: auto !important; max-width: none !important; overflow: visible !important;
    margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important;
    box-shadow: none !important; background: #fff !important; transform: none !important; break-inside: auto !important;
  }
  body *:not(:has(.psy-report)):not(.psy-report):not(.psy-report *) { display: none !important; }
  .psy-report, .psy-report-section { overflow: visible !important; }
  .psy-report { font-size: 10pt; }
  .psy-report-cover { border: 0; padding: 0; }
  /* Sections flow one after another; only the cover gets a page of its own. A page per section left
     most pages nearly empty, since many sections hold one or two rows. */
  .psy-report-cover { break-after: page; }
  .psy-report-section { margin-top: 16pt; }
  .psy-report-h2, .psy-report-h3 { break-after: avoid; }
  .psy-report-h2 { font-size: 13pt; margin-bottom: 6pt; }
  .psy-report-table tr, .psy-report-box { break-inside: avoid; }
  .psy-report-box { padding: 8pt 10pt; margin-bottom: 6pt; }
  .psy-report-signatures { margin-top: 28pt; gap: 32pt 32pt; break-inside: avoid; }
  .psy-report-table th { background: #eef3ef !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`;
}
