import * as React from "react";
import { ProcedureClinicalDetails } from "@/components/ProcedureClinicalDetails";
import { AcademicRecordDetails } from "@/components/AcademicRecordDetails";
import { readAcademicRecord, academicSectionName } from "@/lib/academic-logbook";
import { isDemoMode } from "@/lib/session";
import { useCurrentUser } from "@/hooks/use-current-user";
import { loadPrintableRecord } from "@/lib/printable-logbook";
import { apiGet } from "@/lib/apiClient";
import { formatLogbookDate } from "@/lib/logbook-config";
import { useDepartment } from "@/lib/department-context";
import { logCustomFieldVisible } from "@/lib/log-custom-fields";
import { Printer, X, BookOpen } from "lucide-react";
import { useMobileCellLabels } from "@/components/ui/table";
import { QuarterlyAppraisalBody } from "@/components/QuarterlyAppraisalRecord";
import { MonthlyAssessmentMatrix } from "@/components/MonthlyAssessmentSection";
import { MochiErrorBoundary, MochiFetchError } from "@/components/MochiErrorBoundary";
import { type QuarterlyAppraisal } from "@/lib/quarterly-appraisal";

const STATUS_LABELS: Record<string, string> = {
  verified: "Verified",
  pending: "Pending",
  approved: "Approved",
  submitted: "Submitted",
  rejected: "Rejected",
  completed: "Completed",
};

function StatusPill({ status }: { status: string }) {
  const colours: Record<string, string> = {
    verified: "bg-[#e8f5e9] text-[#1b5e20] border border-[#a5d6a7]",
    approved: "bg-[#e8f5e9] text-[#1b5e20] border border-[#a5d6a7]",
    completed: "bg-[#e8f5e9] text-[#1b5e20] border border-[#a5d6a7]",
    pending: "bg-[#fef9c3] text-[#854d0e] border border-[#fde047]",
    submitted: "bg-[#fef9c3] text-[#854d0e] border border-[#fde047]",
    rejected: "bg-[#fee2e2] text-[#991b1b] border border-[#fca5a5]",
  };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${colours[status] ?? "bg-slate-100 text-slate-700 border border-slate-200"}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

function CoverPage({ profile, name, pilot }: { profile: any; name: string; pilot:boolean }) {
  if (!profile) return null;
  const mentorRole = profile.mentorRole === "hod" ? "Head of Department" : profile.mentorRole === "professor" ? "Professor" : "Supervisor";
  const joiningDate = profile.dateOfJoining ? formatLogbookDate(profile.dateOfJoining) : null;
  const printedDate = new Date().toLocaleString("en-IN", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });

  const [course, setCourse] = React.useState(() => (pilot ? profile.course : localStorage.getItem("logbook_course")) || profile.course || "MD/MS Program");
  
  React.useEffect(() => {
    if (!pilot) localStorage.setItem("logbook_course", course);
  }, [course]);

  return (
    <div
      className="cover-page flex flex-col items-center justify-between min-h-[90vh] break-after-page no-break px-6 py-8 sm:px-12 sm:py-10 text-ink box-border"
      style={{
        fontFamily: "system-ui, sans-serif",
        background: "var(--gothos-bg)",
        breakAfter: "page",
        pageBreakAfter: "always",
        breakInside: "avoid",
        pageBreakInside: "avoid",
      }}
    >
      {/* Header band */}
      <div className="flex flex-col items-center gap-2 mb-8 text-center w-full">
        <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-deep text-white shadow-lg mb-1">
          <BookOpen size={28} />
        </div>
        <p className="text-2xl sm:text-3xl font-extrabold text-ink text-center w-full leading-snug">{profile.collegeName}</p>
        <p className="text-xs font-bold uppercase tracking-[0.25em] text-forest">Electronic Logbook</p>
      </div>

      {/* Main title */}
      <div className="text-center mb-8 w-full max-w-2xl flex flex-col items-center">
        <h1 className="text-4xl sm:text-5xl font-extrabold text-ink leading-tight">Resident<br/>Training Record</h1>
        <div className="mt-4 mb-2 flex items-center justify-center w-full">
          <input 
            type="text" 
            readOnly={pilot} value={course}
            onChange={(e) => setCourse(e.target.value)}
            className="text-xl sm:text-2xl font-bold text-forest bg-transparent text-center border-b border-transparent hover:border-input focus:border-forest focus:outline-none w-3/4 placeholder:text-helper transition-colors"
            placeholder="Enter Course (e.g. MD Pediatrics)"
          />
        </div>
        <p className="text-lg font-medium text-forest">Department of {profile.department ?? "—"}</p>
      </div>

      {/* Resident card */}
      <div className="w-full max-w-sm rounded-2xl border border-line-soft bg-white shadow-md px-6 py-5 text-center mb-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-helper mb-2">Resident</p>
        <h2 className="text-2xl font-bold text-ink mb-1">{name}</h2>
        {profile.registrationNumber && (
          <p className="text-sm text-helper font-mono mt-0.5">{profile.registrationNumber}</p>
        )}
        <div className="mt-3 border-t border-line-soft pt-3">
          {joiningDate && <p className="text-xs sm:text-sm text-soft-ink">Date of joining: {joiningDate}</p>}
          {profile.batch && <p className="text-xs text-helper mt-0.5">Batch of {profile.batch}</p>}
        </div>
      </div>

      {/* Guide */}
      {profile.mentorName && (
        <div className="text-center mb-6">
          <p className="text-[10px] uppercase tracking-[0.2em] text-helper mb-1">Under the Guidance of</p>
          <p className="text-lg font-bold text-ink">{profile.mentorName}</p>
          <p className="text-xs text-helper">{mentorRole}</p>
        </div>
      )}

      {/* Footer */}
      <div className="mt-auto pt-4 text-center text-xs text-helper">
        <p>Generated on {printedDate}</p>
        <p className="mt-1">This document is system-generated and confidential.</p>
      </div>
    </div>
  );
}

function SectionHeader({ number, title, id }: { number: string; title: string; id?: string }) {
  return (
    <div id={id} className="flex items-baseline gap-3 mb-5 pb-3 border-b-2 border-forest break-after-avoid">
      <span className="text-[11px] font-black uppercase tracking-[0.2em] text-forest">{number}</span>
      <h3 className="text-lg font-bold text-ink">{title}</h3>
    </div>
  );
}

type PrintableSection = { id: string; title: string; number: string };

function ContentsPage({ sections }: { sections: PrintableSection[] }) {
  return (
    <div className="max-w-[900px] mx-auto min-h-[90vh] break-after-page bg-white px-6 py-8 sm:px-10 sm:py-10 text-ink" style={{ fontFamily: "system-ui, sans-serif" }}>
      <div className="mb-8 border-b-2 border-forest pb-3">
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-forest">Resident Training Record</p>
        <h2 className="mt-1 text-2xl font-extrabold">Contents</h2>
      </div>
      <ol className="space-y-3">
        {sections.map((section) => (
          <li key={section.id} className="border-b border-line-soft pb-2">
            <a href={`#logbook-section-${section.id}`} className="flex items-baseline gap-3 text-sm text-ink no-underline">
              <span className="w-8 shrink-0 font-black text-forest">{section.number}</span>
              <span className="font-semibold">{section.title}</span>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

function EmptySection() {
  return <p className="text-sm text-helper italic">No records found.</p>;
}

function postingDurationDays(startDate: string, endDate: string): number | null {
  const start = Date.parse(`${startDate?.slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${endDate?.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.floor((end - start) / 86_400_000) + 1;
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={`py-2 px-3 text-[10px] font-bold uppercase tracking-wider text-helper bg-mist border-b border-t border-line-soft whitespace-nowrap ${right ? "text-right" : "text-left"}`}>
      {children}
    </th>
  );
}

function Td({ children, right, muted }: { children: React.ReactNode; right?: boolean; muted?: boolean }) {
  return (
    <td className={`py-2 px-3 text-[11px] border-b border-line-soft align-top ${right ? "text-right" : "text-left"} ${muted ? "text-helper" : "text-ink"}`}>
      {children}
    </td>
  );
}

function AggregateSummary({ rows, label }: { rows: any[]; label: string }) {
  if (!rows || rows.length === 0) return null;
  const verified = rows.filter(r => r.status === "verified" || r.status === "approved" || r.status === "completed").length;
  const pending = rows.filter(r => r.status === "pending" || r.status === "submitted").length;
  const rejected = rows.filter(r => r.status === "rejected").length;
  return (
    <div className="mt-4 flex flex-wrap gap-2 sm:gap-3 text-[10px] font-bold uppercase tracking-wider justify-end">
      <div className="bg-mist text-ink px-3 py-1.5 rounded-lg border border-line-soft shadow-sm">
        Total {label}: <span className="font-extrabold ml-1">{rows.length}</span>
      </div>
      <div className="bg-[#e8f5e9] text-[#1b5e20] px-3 py-1.5 rounded-lg border border-[#a5d6a7] shadow-sm">
        Verified: <span className="font-extrabold ml-1">{verified}</span>
      </div>
      <div className="bg-[#fef9c3] text-[#854d0e] px-3 py-1.5 rounded-lg border border-[#fde047] shadow-sm">
        Pending: <span className="font-extrabold ml-1">{pending}</span>
      </div>
      {rejected > 0 && (
        <div className="bg-[#fee2e2] text-[#991b1b] px-3 py-1.5 rounded-lg border border-[#fca5a5] shadow-sm">
          Rejected: <span className="font-extrabold ml-1">{rejected}</span>
        </div>
      )}
    </div>
  );
}

export function PrintableLogbook() {
  const user = useCurrentUser();
  const hideUhid = isDemoMode();
  const { config, clinicalWorkCategories, clinicalWorkSubtypes, competencyLevels, procedureFields, caseLogFields = [], academicLogbook, label } = useDepartment();
  const features = config?.enabledFeatures ?? {};
  const hideCaseId = hideUhid || features.psychiatryWorkspace === true;
  const dynamicProcedureFields = Boolean(features.dynamicProcedureFields);
  const activeProcedureFields = dynamicProcedureFields ? (procedureFields ?? []) : undefined;
  const [data, setData] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  // On a phone screen the record's tables read as cards; printing is unchanged.
  const documentRef = React.useRef<HTMLDivElement>(null);
  useMobileCellLabels(documentRef, true, data);
  const printStarted = React.useRef(false);
  const loadSequence = React.useRef(0);

  const closePrintView = React.useCallback(() => {
    if (window.opener && !window.opener.closed) { window.close(); return; }
    if (window.history.length > 1) window.history.back();
    else window.location.assign("/");
  }, []);

  const fetchAll = React.useCallback(async () => {
    const sequence = ++loadSequence.current;
    printStarted.current = false;
    if (!user?.studentProfileId) {
      setError("User profile ID not found in session. Please log in again.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const id = user.studentProfileId;
      const record = await loadPrintableRecord(id, hideUhid, apiGet);
      if (sequence !== loadSequence.current) return;
      setData(record);

    } catch (err) {
      if (sequence !== loadSequence.current) return;
      setError(err instanceof Error ? err.message : "Could not load your complete logbook.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [user?.studentProfileId, hideUhid]);

  React.useEffect(() => { void fetchAll(); return () => { loadSequence.current++; }; }, [fetchAll]);

  React.useEffect(() => {
    if (loading || !data || data.studentId !== user?.studentProfileId || error || printStarted.current) return undefined;

    window.addEventListener("afterprint", closePrintView, { once: true });
    const timer = window.setTimeout(() => {
      if (!documentRef.current) return;
      printStarted.current = true;
      window.print();
    }, 500);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint",closePrintView);
    };
  }, [closePrintView, data, error, loading, user?.studentProfileId]);

  if (loading || (data && data.studentId !== user?.studentProfileId)) return (
    <div className="flex flex-col items-center justify-center min-h-screen gap-4 text-helper">
      <div className="w-10 h-10 rounded-full border-4 border-line-soft border-t-forest animate-spin" />
      <p className="text-sm font-medium">Preparing your logbook PDF…</p>
    </div>
  );

  if (error) {
    return (
      <div className="px-4 py-10 print:hidden">
        <MochiFetchError
          title="Your logbook could not be printed"
          message={error}
          onRetry={fetchAll}
          retrying={loading}
          secondaryAction={{ label: "Cancel", onClick: closePrintView }}
          scope="print-fetch"
        />
      </div>
    );
  }

  if (!data) return null;

  const clinicalNames = new Map([...clinicalWorkCategories, ...clinicalWorkSubtypes].map((item) => [item.value, item.name]));
  const academicTitle = academicLogbook?.title || "Academic Activities";
  const conferenceSectionVisible = features.attendedConferences === true || (data.conferences?.length ?? 0) > 0;
  const completionTitle = data.review.status === "approved" ? "Final Completion Decision" : "Interim Logbook Record";
  const printableSections = [
    ...(!features.hidePostings ? [{ id: "postings", title: "Postings & Rotations" }] : []),
    ...(!features.hideCaseLogs ? [{ id: "cases", title: "Clinical Case Logs" }] : []),
    ...(!features.hideProcedureLogs ? [{ id: "procedures", title: "Procedure Logs" }] : []),
    ...(features.clinicalWorks ? [{ id: "clinical-work", title: "Clinical Work" }] : []),
    { id: "academics", title: academicTitle },
    ...(conferenceSectionVisible ? [{ id: "conferences", title: "Conferences, CME & Workshops" }] : []),
    // internalAssessmentScores: exam marks and quarterly appraisals stay in the app, never in the printed logbook.
    ...(!features.internalAssessmentScores ? [{ id: "assessments", title: "Assessments" }] : []),
    { id: "certifications", title: "Certifications" },
    { id: "thesis", title: "Thesis" },
    { id: "monthly-evaluations", title: "Monthly Evaluations" },
    ...(!features.internalAssessmentScores ? [{ id: "quarterly-appraisals", title: "Quarterly Appraisals" }] : []),
    { id: "completion-review", title: completionTitle },
  ].map((section, index) => ({ ...section, number: String(index + 1).padStart(2, "0") }));
  const sectionNumber = (id: string) => printableSections.find((section) => section.id === id)?.number ?? "";
  const sectionAnchor = (id: string) => "logbook-section-" + id;

  const regNumber = data?.profile?.registrationNumber ?? "—";
  const department = data?.profile?.department ?? "—";
  const joiningYear = data?.profile?.joiningYear ?? "—";

  return (
    <MochiErrorBoundary scope="print">
      <style>{`
        @media print {
          @page { size: A4; margin: 15mm 16mm 16mm 16mm; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .print\\:hidden { display: none !important; }
          .break-after-page { break-after: page; page-break-after: always; }
          .break-before-page { break-before: page; page-break-before: always; }
          .no-break { break-inside: avoid; page-break-inside: avoid; }
          .cover-page {
            box-sizing: border-box !important;
            height: 250mm !important;
            max-height: 250mm !important;
            padding: 10mm 10mm !important;
            break-after: page !important;
            page-break-after: always !important;
            break-inside: avoid !important;
            page-break-inside: avoid !important;
            overflow: hidden !important;
          }
          thead.print-header-group {
            display: table-header-group !important;
            break-inside: avoid;
          }
        }
      `}</style>

      <CoverPage pilot={data.pilot} profile={data.profile} name={user?.name ?? "—"} />
      <ContentsPage sections={printableSections} />

      {/* Main document */}
      <div ref={documentRef} className="bg-white px-4 py-8 sm:px-10 sm:py-10 max-w-[900px] mx-auto text-ink" style={{ fontFamily: "system-ui, sans-serif" }}>
        <table className="w-full border-collapse m-0 p-0 border-0">
          <thead className="print-header-group">
            <tr>
              <td className="p-0 border-0">
                {/* Running header on every printed page — native repeating header at top of each page */}
                <div className="hidden print:flex items-center justify-between border-b-2 border-forest pb-2 mb-6 bg-white">
                  <div className="flex items-center gap-3">
                    <div style={{ width: 4, height: 26, background: "var(--gothos-forest)", borderRadius: 3, flexShrink: 0 }} />
                    <div>
                      <p style={{ fontSize: 11, fontWeight: 800, color: "var(--gothos-ink)", margin: 0, lineHeight: 1.2 }}>{user?.name ?? "—"}</p>
                      <p style={{ fontSize: 9, color: "var(--gothos-muted)", margin: 0, marginTop: 1 }}>
                        {data.profile?.collegeName} &nbsp;·&nbsp; Dept. of {department}&nbsp;&nbsp;|&nbsp;&nbsp;Reg. No:&nbsp;<span style={{ fontWeight: 700, color: "var(--gothos-ink)" }}>{regNumber}</span>
                      </p>
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <p style={{ fontSize: 9, fontWeight: 700, color: "var(--gothos-forest)", textTransform: "uppercase", letterSpacing: "0.1em", margin: 0 }}>Electronic Logbook</p>
                    <p style={{ fontSize: 8, color: "var(--gothos-muted)", margin: 0, marginTop: 1 }}>Resident Training Record · {new Date().getFullYear()}</p>
                  </div>
                </div>
              </td>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="p-0 border-0 align-top">
                {/* Document identity bar */}
        <div className="flex flex-wrap items-start justify-between gap-4 mb-10 pb-6 border-b border-line-soft">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-forest mb-1">{data.profile?.collegeName}</p>
            <h1 className="text-2xl font-extrabold text-ink">{user?.name ?? "—"}</h1>
            <p className="text-sm text-helper mt-0.5">Department of {department}</p>
          </div>
          <div className="text-right text-xs text-helper space-y-0.5">
            <p><span className="font-semibold text-ink">Reg. No:</span> {regNumber}</p>
            <p><span className="font-semibold text-ink">Batch:</span> {joiningYear}</p>
            <p><span className="font-semibold text-ink">Printed:</span> {new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" })}</p>
          </div>
        </div>

        {/* ── 1. Postings ───────────────────────────────── */}
        {!features.hidePostings && <div className="mb-12 no-break">
          <SectionHeader id={sectionAnchor("postings")} number={sectionNumber("postings")} title="Postings & Rotations" />
          {(() => { const rows = data.postings.filter((p: any) => p.status !== "rejected"); return rows.length === 0 ? <EmptySection /> : (
            <>
              <table data-mobile="cards" className="w-full border-collapse">
                <thead><tr>
                  <Th>{label("postings.printColumn")}</Th><Th>Start</Th><Th>End</Th><Th right>Total Days</Th><Th>Supervisor</Th><Th>Status</Th>
                </tr></thead>
                <tbody>
                  {rows.map((p: any, i: number) => (
                    <tr key={p.id} className={i % 2 === 0 ? "bg-white" : "bg-mist"}>
                      <Td><span className="font-semibold">{p.ward}</span></Td>
                      <Td>{formatLogbookDate(p.startDate)}</Td>
                      <Td>{formatLogbookDate(p.endDate)}</Td>
                      <Td right>{postingDurationDays(p.startDate, p.endDate) ?? "-"}</Td>
                      <Td>{p.supervisorName ?? "—"}</Td>
                      <Td><StatusPill status={p.status ?? "pending"} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <AggregateSummary rows={data.postings} label="Postings" />
            </>
          ); })()}
        </div>}

        {/* ── Case Logs ─────────────────────────────────── */}
        {!features.hideCaseLogs && <div className="mb-12 break-before-page">
          <SectionHeader id={sectionAnchor("cases")} number={sectionNumber("cases")} title="Clinical Case Logs" />
          {(() => { const rows = data.cases.filter((c: any) => c.status !== "rejected"); return rows.length === 0 ? <EmptySection /> : (
            <>
              <table data-mobile="cards" className="w-full border-collapse">
                <thead><tr>
                  <Th>#</Th><Th>Date</Th>
                  {!hideCaseId && <Th>{label("caseLog.caseId")}</Th>}
                  <Th>Age / Gender</Th><Th>Category</Th><Th>Diagnosis</Th><Th>Status</Th>
                </tr></thead>
                <tbody>
                  {rows.map((c: any, i: number) => (
                    <tr key={c.id} className={i % 2 === 0 ? "" : "bg-mist"}>
                      <Td muted>{rows.length - i}</Td>
                      <Td>{formatLogbookDate(c.date)}</Td>
                      {!hideCaseId && <Td muted={!c.patientUhid}>{c.patientUhid || "—"}</Td>}
                      <Td>{[c.patientAge, c.patientGender].filter(Boolean).join(" / ") || "—"}</Td>
                      <Td>{c.category || "—"}</Td>
                      <Td>
                        <span className="font-medium">{c.diagnosisFinal || c.diagnosisProvisional || "—"}</span>
                        {(() => {
                          const visibleValues = caseLogFields
                            .filter((field) => logCustomFieldVisible(field, c.customFields ?? {}))
                            .map((field) => ({ key: field.key, label: field.label, val: c.customFields?.[field.key] }))
                            .filter((entry) => Boolean(entry.val));
                          if (!visibleValues.length) return null;
                          return (
                            <div className="mt-1 space-y-0.5 text-[11px] text-slate-600">
                              {visibleValues.map((entry) => (
                                <div key={entry.key}><span className="font-semibold">{entry.label}:</span> {entry.val}</div>
                              ))}
                            </div>
                          );
                        })()}
                      </Td>
                      <Td><StatusPill status={c.status ?? "pending"} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <AggregateSummary rows={data.cases} label="Cases" />
            </>
          ); })()}
        </div>}

        {/* ── Procedure Logs ────────────────────────────── */}
        {!features.hideProcedureLogs && <div className="mb-12 break-before-page">
          <SectionHeader id={sectionAnchor("procedures")} number={sectionNumber("procedures")} title="Procedure Logs" />
          {(() => { const rows = data.procs.filter((p: any) => p.status !== "rejected"); return rows.length === 0 ? <EmptySection /> : (
            <>
              <table data-mobile="cards" className="w-full border-collapse">
                <thead><tr>
                  <Th>#</Th><Th>Date</Th><Th>Procedure</Th><Th>Group</Th>
                  {!hideUhid && <Th>{label("caseLog.caseId")}</Th>}
                  <Th>Resident-Declared Level</Th><Th>Faculty-Confirmed Level</Th><Th>Status</Th>
                </tr></thead>
                <tbody>
                  {rows.map((p: any, i: number) => (
                    <tr key={p.id} className={i % 2 === 0 ? "" : "bg-mist"}>
                      <Td muted>{rows.length - i}</Td>
                      <Td>{formatLogbookDate(p.date)}</Td>
                      <Td><span className="font-medium">{p.procedureName}</span>
                        {((dynamicProcedureFields && (activeProcedureFields?.length ?? 0) > 0) || (!dynamicProcedureFields && (features.procedureClinicalDetails || p.setting))) && (
                          <ProcedureClinicalDetails entry={p} fields={activeProcedureFields} />
                        )}
                      </Td>
                      <Td>{p.procedureGroup ?? "—"}</Td>
                      {!hideUhid && <Td muted={!p.patientUhid}>{p.patientUhid || "—"}</Td>}
                      <Td muted={!p.competencyLevel}>{p.competencyLevel || "—"}</Td>
                      <Td muted={!p.facultyVerifiedLevel}>{p.facultyVerifiedLevel || "—"}</Td>
                      <Td><StatusPill status={p.status ?? "pending"} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <AggregateSummary rows={data.procs} label="Procedures" />
            </>
          ); })()}
        </div>}

        {/* ── Clinical Works ────────────────────────────── */}
        {features.clinicalWorks && <div className="mb-12 break-before-page">
          <SectionHeader id={sectionAnchor("clinical-work")} number={sectionNumber("clinical-work")} title="Clinical Work" />
          {(() => { const rows = data.clinicalWorks.filter((c: any) => c.status !== "rejected"); return rows.length === 0 ? <EmptySection /> : (
            <>
              <table data-mobile="cards" className="w-full border-collapse">
                <thead><tr>
                  <Th>#</Th><Th>Date</Th><Th>Category</Th><Th>Sub-type</Th>
                  {!hideUhid && <Th>Case No.</Th>}
                  <Th>Age / Sex</Th>
                  
                  {<Th>Findings</Th>}
                  {competencyLevels.length > 0 && <Th>Competency</Th>}
                  <Th>Status</Th>
                </tr></thead>
                <tbody>
                  {rows.map((c: any, i: number) => (
                    <tr key={c.id} className={i % 2 === 0 ? "" : "bg-mist"}>
                      <Td muted>{rows.length - i}</Td>
                      <Td>{formatLogbookDate(c.date)}</Td>
                      <Td><span className="font-medium">{clinicalNames.get(c.category) ?? c.category}</span></Td>
                      <Td muted={!c.subType}>{c.subType ? clinicalNames.get(c.subType) ?? c.subType : "—"}</Td>
                      {!hideUhid && <Td>{c.caseNumber}</Td>}
                      <Td>{[c.patientAge, c.patientSex].filter(Boolean).join(" / ")}</Td>
                      
                      {<Td muted={!c.clinicalFindings}><div className="whitespace-pre-wrap max-w-xs">{c.clinicalFindings || "—"}</div></Td>}
                      {competencyLevels.length > 0 && <Td muted={!c.competency}>{c.competency || "—"}</Td>}
                      <Td><StatusPill status={c.status ?? "pending"} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <AggregateSummary rows={data.clinicalWorks} label="Clinical work" />
            </>
          ); })()}
        </div>}

        {/* ── 4. Academic Activities ────────────────────── */}
        <div className="mb-12 break-before-page">
          <SectionHeader id={sectionAnchor("academics")} number={sectionNumber("academics")} title={academicTitle} />
          {(() => {
            const rows = data.academics.filter((a: any) => a.status !== "rejected");
            if (rows.length === 0) return <EmptySection />;
            const grouped = new Map<string, any[]>();
            for (const row of rows) {
              const activityType = String(row.activityType ?? row.type ?? "Other");
              grouped.set(activityType, [...(grouped.get(activityType) ?? []), row]);
            }
            const activityOrder = new Map((academicLogbook?.sections ?? []).map((section, index) => [section.value, index]));
            const groups = [...grouped.entries()].map(([activityType, activities]) => ({
              activityType,
              title: academicSectionName(academicLogbook, activityType).replace(/_/g, " "),
              rows: activities.sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? ""))),
            })).sort((a, b) => (activityOrder.get(a.activityType) ?? Number.MAX_SAFE_INTEGER)
              - (activityOrder.get(b.activityType) ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title));
            return (
            <>
              <table data-mobile="cards" className="w-full border-collapse">
                <thead><tr>
                  <Th>#</Th><Th>Date</Th><Th>Topic / Title</Th><Th>Supervisor</Th><Th>Grade</Th><Th>Status</Th>
                </tr></thead>
                <tbody>
                  {groups.map((group) => (
                    <React.Fragment key={group.activityType}>
                      <tr><td colSpan={6} className="border-b border-line-soft bg-mist px-3 py-2 text-xs font-bold text-forest">{group.title}</td></tr>
                      {group.rows.map((a: any) => {
                        const rowIndex = rows.findIndex((row: any) => row.id === a.id);
                        return (
                          <tr key={a.id} className={rowIndex % 2 === 0 ? "" : "bg-mist"}>
                            <Td muted>{rows.length - rowIndex}</Td>
                            <Td>{formatLogbookDate(a.date)}</Td>
                            <Td><span className="font-medium">{a.topic ?? "-"}</span></Td>
                            <Td muted={!a.supervisorName}>{a.supervisorName || "-"}</Td>
                            <Td muted={!a.facultyGrade}>{a.facultyGrade || "-"}</Td>
                            <Td><StatusPill status={a.status ?? "pending"} /></Td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
              <div className="mt-6 space-y-6">
                {groups.map((group) => {
                  const reflectionGroup = group.title.trim().toLowerCase() === "reflective practice";
                  const renderDetails = (row: any) => (
                    <article key={row.id} className="border-l-2 border-line-soft pl-3">
                      <h5 className="font-semibold text-ink">{formatLogbookDate(row.date)} · {row.topic || "-"}</h5>
                      <AcademicRecordDetails activityType={group.activityType} description={row.description} presentationType={row.presentationType} />
                      <p className="mt-2 text-xs">Reviewing faculty: {row.supervisorName || "-"} · Status: {row.status}</p>
                      {row.facultyRemarks && <p className="mt-1 whitespace-pre-wrap text-xs">Faculty remarks: {row.facultyRemarks}</p>}
                    </article>
                  );
                  if (!reflectionGroup) {
                    const detailRows = group.rows.filter((row: any) => row.description || row.presentationType || row.facultyRemarks);
                    return detailRows.length ? (
                      <section key={group.activityType} className="space-y-3">
                        <h4 className="text-sm font-bold text-forest">{group.title}</h4>
                        <div className="space-y-4">{detailRows.map(renderDetails)}</div>
                      </section>
                    ) : null;
                  }
                  const yearRows = [1, 2, 3].map((year) => ({
                    year,
                    rows: group.rows.filter((row: any) => readAcademicRecord(row.description)?.trainingYear === year),
                  }));
                  const unassignedRows = group.rows.filter((row: any) => !readAcademicRecord(row.description));
                  return (
                    <section key={group.activityType} className="space-y-4">
                      <h4 className="text-sm font-bold text-forest">{group.title}</h4>
                      {yearRows.map(({ year, rows: yearItems }) => (
                        <section key={year} className="space-y-3">
                          <h5 className="text-xs font-bold uppercase tracking-wide text-ink">Year {year}</h5>
                          {yearItems.length ? <div className="space-y-4">{yearItems.map(renderDetails)}</div> : <EmptySection />}
                        </section>
                      ))}
                      {unassignedRows.length > 0 && (
                        <section className="space-y-3">
                          <h5 className="text-xs font-semibold text-helper">Training year not recorded</h5>
                          <div className="space-y-4">{unassignedRows.map(renderDetails)}</div>
                        </section>
                      )}
                    </section>
                  );
                })}
              </div>
              <AggregateSummary rows={data.academics} label="Academic Activities" />
            </>
          ); })()}
        </div>

        {/* ── 5. Assessments ───────────────────────────── */}
        {conferenceSectionVisible && (
          <div className="mb-12 break-before-page">
            <SectionHeader id={sectionAnchor("conferences")} number={sectionNumber("conferences")} title="Conferences, CME & Workshops" />
            {(() => {
              const rows = (data.conferences ?? []).filter((row: any) => row.status !== "rejected");
              return rows.length === 0 ? <EmptySection /> : (
                <>
                  <table data-mobile="cards" className="w-full border-collapse">
                    <thead><tr>
                      <Th>#</Th><Th>Date</Th><Th>Event</Th><Th>Level</Th><Th>Category</Th><Th>Participation</Th><Th>Location</Th><Th>Supervisor</Th><Th>Status</Th>
                    </tr></thead>
                    <tbody>
                      {rows.map((row: any, index: number) => (
                        <tr key={row.id} className={index % 2 === 0 ? "" : "bg-mist"}>
                          <Td muted>{rows.length - index}</Td>
                          <Td>{formatLogbookDate(row.date)}</Td>
                          <Td><span className="font-medium">{row.conferenceName}</span><div className="text-[10px] text-helper">{row.conferenceType === "cme" ? "CME" : row.conferenceType === "workshop" ? "Workshop" : "Conference"}</div></Td>
                          <Td muted={!row.level}>{row.level || "-"}</Td>
                          <Td muted={!row.category}>{row.category || "-"}</Td>
                          <Td>{row.role === "presented" ? "Presented" : "Attended"}</Td>
                          <Td muted={!row.location}>{row.location || "-"}</Td>
                          <Td muted={!row.supervisorName}>{row.supervisorName || "-"}</Td>
                          <Td><StatusPill status={row.status ?? "pending"} /></Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <AggregateSummary rows={data.conferences} label="Conference records" />
                </>
              );
            })()}
          </div>
        )}
        {!features.internalAssessmentScores && <div className="mb-12 no-break">
          <SectionHeader id={sectionAnchor("assessments")} number={sectionNumber("assessments")} title="Assessments" />
          {data.assessments.length === 0 ? <EmptySection /> : (
            <table data-mobile="cards" className="w-full border-collapse">
              <thead><tr>
                <Th>Date</Th><Th>Exam Name</Th><Th>Type</Th><Th right>Marks</Th><Th>Assessed By</Th>
              </tr></thead>
              <tbody>
                {data.assessments.map((a: any, i: number) => (
                  <tr key={a.id} className={i % 2 === 0 ? "" : "bg-mist"}>
                    <Td>{formatLogbookDate(a.date)}</Td>
                    <Td><span className="font-medium">{a.examName}</span></Td>
                    <Td>{a.type}</Td>
                    <Td right><span className="font-bold">{a.marks}</span>{a.maximum ? <span className="text-helper"> / {a.maximum}</span> : ""}</Td>
                    <Td muted={!a.assessorName}>{a.assessorName || "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>}

        {/* ── 6. Certifications ────────────────────────── */}
        <div className="mb-12 no-break">
          <SectionHeader id={sectionAnchor("certifications")} number={sectionNumber("certifications")} title="Certifications" />
          {(() => { const rows = data.certifications.filter((c: any) => c.status !== "rejected"); return rows.length === 0 ? <EmptySection /> : (
            <table data-mobile="cards" className="w-full border-collapse">
              <thead><tr>
                <Th>Certificate</Th><Th>Issuing Body</Th><Th>Date Issued</Th><Th>Expiry</Th><Th>Status</Th>
              </tr></thead>
              <tbody>
                {rows.map((c: any, i: number) => (
                  <tr key={c.id} className={i % 2 === 0 ? "" : "bg-mist"}>
                    <Td><span className="font-medium">{c.title}</span></Td>
                    <Td muted={!c.provider}>{c.provider || "—"}</Td>
                    <Td>{formatLogbookDate(c.issueDate)}</Td>
                    <Td>{formatLogbookDate(c.expiryDate)}</Td>
                    <Td><StatusPill status={c.status ?? "pending"} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ); })()}
        </div>

        {/* ── 8. Thesis ────────────────────────────────── */}
        <div className="mb-16 no-break">
          <SectionHeader id={sectionAnchor("thesis")} number={sectionNumber("thesis")} title="Thesis" />
          {!data.thesis ? <EmptySection /> : (
            <div className="rounded-xl border border-line-soft overflow-hidden">
              {[
                ["Thesis Title", data.thesis.thesisTitle],
                ["Protocol Submission", data.thesis.protocolSubmissionDate ? formatLogbookDate(data.thesis.protocolSubmissionDate) : "—"],
                ["IEC Clearance", data.thesis.iecClearanceDate ? formatLogbookDate(data.thesis.iecClearanceDate) : "—"],
                ["Data Collection Start", data.thesis.dataCollectionStartDate ? formatLogbookDate(data.thesis.dataCollectionStartDate) : "—"],
                ["Data Collection End", data.thesis.dataCollectionEndDate ? formatLogbookDate(data.thesis.dataCollectionEndDate) : "—"],
                ["Thesis Submission", data.thesis.submissionDate ? formatLogbookDate(data.thesis.submissionDate) : "—"],
                ["Protocol Status", data.thesis.protocolStatus],
                ["Mid-Term Status", data.thesis.midTermStatus],
                ["Final Submission Status", data.thesis.finalSubmissionStatus],
              ].map(([label, value], i) => (
                <div key={label} className={`flex gap-4 px-4 py-2.5 text-xs ${i % 2 === 0 ? "bg-white" : "bg-mist"}`}>
                  <span className="w-48 shrink-0 font-semibold text-helper">{label}</span>
                  <span className="text-ink">{value || "—"}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── 9. Monthly Evaluations or Quarterly Appraisals ────────────────────── */}
        <section className="mb-16 break-before-page">
          <SectionHeader id={sectionAnchor("monthly-evaluations")} number={sectionNumber("monthly-evaluations")} title="Monthly Evaluations" />
          {(data.monthlyAssessments ?? []).length === 0 ? (
            <EmptySection />
          ) : (
            <MonthlyAssessmentMatrix assessments={data.monthlyAssessments} printable />
          )}
        </section>
        {!features.internalAssessmentScores && <section className="mb-16 break-before-page">
          <SectionHeader id={sectionAnchor("quarterly-appraisals")} number={sectionNumber("quarterly-appraisals")} title="Quarterly Appraisals" />
          {data.appraisals.length === 0 ? <EmptySection /> : data.appraisals.map((appraisal: QuarterlyAppraisal) =>
            <QuarterlyAppraisalBody key={appraisal.id} appraisal={appraisal} />)}
        </section>}
        <section className="break-before-page rounded-xl border border-line-soft bg-white p-6">
          <SectionHeader id={sectionAnchor("completion-review")} number={sectionNumber("completion-review")} title={completionTitle} />
          <p className="mt-2 font-medium">Status: {data.review.status}</p>
          {data.review.currentDecision && <p>Decision recorded by user {data.review.currentDecision.signerId} on {formatLogbookDate(data.review.currentDecision.decidedAt)} · Policy version {data.review.version}</p>}
          {data.review.gaps?.map((gap: string) => <p key={gap} className="mt-2">{gap}</p>)}
          {data.review.progress?.targets?.map((target: any) => <p key={target.targetKey} className="mt-2">{target.group} · {target.name}: {target.credited}/{target.required} credited, {target.remaining} remaining</p>)}
          {data.review.months?.map((month: any) => <p key={month.month} className="mt-1">{month.month} · {month.status} · {month.signerId ?? "No review yet"} · {month.date ? formatLogbookDate(month.date) : "-"}</p>)}
        </section>
              </td>
            </tr>
          </tbody>
        </table>

        {/* Print controls */}
        <div className="mt-10 flex justify-center gap-3 print:hidden">
          <button onClick={() => window.print()} className="flex items-center gap-2 rounded-xl bg-forest px-5 py-2 text-sm font-semibold text-white">
            <Printer className="h-4 w-4" /> Print / Save as PDF
          </button>
          <button onClick={closePrintView} className="flex items-center gap-2 rounded-xl border border-input bg-white px-5 py-2 text-sm text-ink">
            <X className="h-4 w-4" /> Close
          </button>
        </div>
      </div>
    </MochiErrorBoundary>
  );
}
