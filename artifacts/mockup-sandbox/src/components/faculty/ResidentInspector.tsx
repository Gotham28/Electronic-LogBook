import * as React from "react";
import { ProcedureClinicalDetails } from "@/components/ProcedureClinicalDetails";
import { AcademicRecordDetails } from "@/components/AcademicRecordDetails";
import { academicSectionName } from "@/lib/academic-logbook";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ResponsiveModal,
  ResponsiveModalClose,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/ui/responsive-modal";
import { DemoCount, DemoProgress } from "@/components/DemoMotion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { ArrowLeft, BookOpen, X } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatLogbookDate } from "@/lib/logbook-config";
import { CaseLogDetails, type CaseLogDetailRecord } from "@/components/CaseLogDetails";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { PostingAttachments } from "@/components/PostingAttachments";
import { apiGet, openCertificateFile } from "@/lib/apiClient";
import { isDemoMode } from "@/lib/session";
import type { useCurrentUser } from "@/hooks/use-current-user";
import { MonthlyAssessmentMatrix } from "@/components/MonthlyAssessmentSection";
import type { MonthlyAssessment } from "@workspace/api-zod";
import { useDepartment } from "@/lib/department-context";
import type { LogFilter, MenteeProgress } from "./types";
import { renderLogStatusBadge } from "./badges";
import {
  AssessmentEditForm,
  AwardReviewForm,
  CertReviewForm,
  PostingReviewForm,
  ProcedureLogReviewForm,
  ThesisReviewForm,
} from "./ReviewForms";
import { FilterBanner, LogbookCategoryCards, ProgressTabContent, type LogbookCategory } from "./ProgressTab";
import { ResidentProgressRing } from "./FacultyResidents";
import { MobileRecordCard, MobileRecordEmpty, MobileRecordError } from "./MobileRecordCard";

// Inspector state is created by ProfessorPortal (which stays mounted while the
// review queue reloads), so an open logbook keeps its tab and expanded rows.
export function useResidentInspector(
  selectedMentee: any | null,
  config: ReturnType<typeof useDepartment>["config"],
  monthlyAssessmentEnabled: boolean,
) {
  const [menteeLogs, setMenteeLogs] = React.useState<any>(null);
  const [menteeProgress, setMenteeProgress] = React.useState<MenteeProgress | null>(null);
  const [menteeProgressError, setMenteeProgressError] = React.useState<string | null>(null);
  // AGENTS.md sec 7: a section whose load failed shows an error, never its "none found" message.
  const [menteeLoadErrors, setMenteeLoadErrors] = React.useState<Record<string, string>>({});
  const [menteeLogsLoading, setMenteeLogsLoading] = React.useState(false);
  const [menteePostings, setMenteePostings] = React.useState<any[]>([]);
  const [menteeThesis, setMenteeThesis] = React.useState<any | null>(null);
  const [menteeCerts, setMenteeCerts] = React.useState<any[]>([]);
  const [menteeAwards, setMenteeAwards] = React.useState<any[]>([]);
  const [menteeAssessments, setMenteeAssessments] = React.useState<any[]>([]);
  const [menteeMonthlyAssessments, setMenteeMonthlyAssessments] = React.useState<MonthlyAssessment[]>([]);
  const [menteeAttendance, setMenteeAttendance] = React.useState<any[]>([]);
  const [reviewBusy, setReviewBusy] = React.useState(false);
  const [expandedCaseIds, setExpandedCaseIds] = React.useState<Set<number>>(new Set());
  const [expandedProcIds, setExpandedProcIds] = React.useState<Set<number>>(new Set());


  // Dialog inner tab & click-through filter
  const [dialogTab, setDialogTab] = React.useState("progress");
  const [logFilter, setLogFilter] = React.useState<LogFilter>(null);

  // "Show all" toggles for bar charts
  const [showAllCaseBars, setShowAllCaseBars] = React.useState(false);
  const [showAllProcBars, setShowAllProcBars] = React.useState(false);
  const [showAllAcadBars, setShowAllAcadBars] = React.useState(false);
  const [showAllClinicalBars, setShowAllClinicalBars] = React.useState(false);

  // ── Fetch /logs and /progress in parallel when selectedMentee changes ────────
  React.useEffect(() => {
    if (!selectedMentee) {
      setMenteeLogs(null);
      setMenteeProgress(null);
      setMenteeProgressError(null);
      setLogFilter(null);
      setDialogTab("progress");
      setMenteePostings([]);
      setMenteeThesis(null);
      setMenteeCerts([]);
      setMenteeAwards([]);
      setMenteeAssessments([]);
      setMenteeMonthlyAssessments([]);
      setMenteeAttendance([]);
      setMenteeLoadErrors({});
      return;
    }
    let mounted = true;
    const fetchBoth = async () => {
      setMenteeLogsLoading(true);
      setMenteeProgressError(null);
      setMenteeLoadErrors({});
      const failed = (section: string, message: string) => {
        if (mounted) setMenteeLoadErrors((current) => ({ ...current, [section]: message }));
      };

      // Fetch /logs independently so a /progress failure doesn't blank the log tables.
      try {
        const logs = await apiGet(`/api/students/${selectedMentee.id}/logs`);
        if (mounted) setMenteeLogs(logs);
      } catch (err: any) {
        if (mounted) toast.error("Failed to load student logs");
        failed("logs", "Could not load this student's logs. Close and reopen to try again.");
      }

      // Fetch /progress independently so a /logs failure doesn't block the progress tab.
      try {
        const progress = await apiGet(`/api/students/${selectedMentee.id}/progress`);
        if (mounted) setMenteeProgress(progress as MenteeProgress);
      } catch (err: any) {
        if (mounted) {
          toast.error("Failed to load progress data");
          setMenteeProgressError(err?.message || "Failed to load progress data");
        }
      }

      // Fetch postings — professors are scoped to their supervisorId
      if (!config?.enabledFeatures?.hidePostings) {
        try {
          const postingResp = await apiGet(`/api/students/${selectedMentee.id}/postings`);
          if (mounted) setMenteePostings(postingResp.data || []);
        } catch { failed("postings", "Could not load this student's postings. Close and reopen to try again."); }
      } else if (mounted) {
        setMenteePostings([]);
      }

      // Fetch thesis — professors are scoped to guide/co-guide
      try {
        const thesisResp = await apiGet(`/api/students/${selectedMentee.id}/thesis`);
        if (mounted) setMenteeThesis(thesisResp.data || null);
      } catch { failed("thesis", "Could not load this student's thesis. Close and reopen to try again."); }

      // Fetch certifications — professors scoped to mentee relationship
      try {
        const certsResp = await apiGet(`/api/students/${selectedMentee.id}/certifications`);
        if (mounted) setMenteeCerts(Array.isArray(certsResp) ? certsResp : []);
      } catch (err: any) {
        // 403 is the expected answer for a professor who is not this student's mentor.
        if (err?.status !== 403) failed("certifications", "Could not load this student's certifications. Close and reopen to try again.");
      }

      // Fetch awards
      try {
        const awardsResp = await apiGet(`/api/students/${selectedMentee.id}/awards`);
        if (mounted) setMenteeAwards(awardsResp.data || []);
      } catch { failed("awards", "Could not load this student's awards. Close and reopen to try again."); }

      // Fetch assessments
      try {
        const assessResp = await apiGet(`/api/students/${selectedMentee.id}/assessments`);
        if (mounted) setMenteeAssessments(Array.isArray(assessResp) ? assessResp : (assessResp?.data || []));
      } catch { failed("assessments", "Could not load this student's assessments. Close and reopen to try again."); }

      // Fetch monthly assessments when enabled
      if (monthlyAssessmentEnabled) {
        try {
          const monthlyResp = await apiGet(`/api/monthly-assessments/students/${selectedMentee.id}`);
          if (mounted) setMenteeMonthlyAssessments(Array.isArray(monthlyResp) ? monthlyResp : []);
        } catch { failed("monthlyAssessments", "Could not load this student's monthly evaluations. Close and reopen to try again."); }
      } else if (mounted) {
        setMenteeMonthlyAssessments([]);
      }

      // Fetch attendance
      try {
        const attResp = await apiGet(`/api/students/${selectedMentee.id}/attendance`);
        if (mounted) setMenteeAttendance(Array.isArray(attResp) ? attResp : (attResp?.data || []));
      } catch { failed("attendance", "Could not load this student's attendance. Close and reopen to try again."); }

      if (mounted) setMenteeLogsLoading(false);
    };
    fetchBoth();
    return () => { mounted = false; };
  }, [selectedMentee]);

  return {
    menteeLogs, setMenteeLogs,
    menteeProgress, setMenteeProgress,
    menteeProgressError, setMenteeProgressError,
    menteeLoadErrors, setMenteeLoadErrors,
    menteeLogsLoading, setMenteeLogsLoading,
    menteePostings, setMenteePostings,
    menteeThesis, setMenteeThesis,
    menteeCerts, setMenteeCerts,
    menteeAwards, setMenteeAwards,
    menteeAssessments, setMenteeAssessments,
    menteeMonthlyAssessments,
    menteeAttendance,
    reviewBusy, setReviewBusy,
    expandedCaseIds, setExpandedCaseIds,
    expandedProcIds, setExpandedProcIds,
    dialogTab, setDialogTab,
    logFilter, setLogFilter,
    showAllCaseBars, setShowAllCaseBars,
    showAllProcBars, setShowAllProcBars,
    showAllAcadBars, setShowAllAcadBars,
    showAllClinicalBars, setShowAllClinicalBars,
  };
}

export function ResidentInspector({
  inspector,
  selectedMentee,
  onClose,
  currentUser,
  isHodUser,
  callerIsHod,
  hideUhid,
  askMochiButton,
  policy,
  roleChoices,
  canVerifyCompetency,
  showProcedureDetails,
  dynamicProcedureFields,
  activeProcedureFields,
  procedureDetailsField,
  microbiologyCaseFields,
  yearlyAttendance,
  monthlyAssessmentEnabled,
  clinicalNames,
  fetchProfessorData,
}: {
  inspector: ReturnType<typeof useResidentInspector>;
  selectedMentee: any | null;
  onClose: () => void;
  currentUser: ReturnType<typeof useCurrentUser>;
  isHodUser: boolean;
  callerIsHod: boolean;
  hideUhid: boolean;
  askMochiButton: React.ReactNode;
  policy: { enrolled: boolean; roles?: string[] } | undefined;
  roleChoices: { id: number; value: string; name: string }[];
  canVerifyCompetency: boolean;
  showProcedureDetails: boolean;
  dynamicProcedureFields: boolean;
  activeProcedureFields: ReturnType<typeof useDepartment>["procedureFields"] | undefined;
  procedureDetailsField: boolean;
  microbiologyCaseFields: boolean;
  yearlyAttendance: boolean;
  monthlyAssessmentEnabled: boolean;
  clinicalNames: Map<string, string>;
  fetchProfessorData: () => Promise<void>;
}) {
  const { config, caseCategories: deptCaseCategories, procedures: deptProcedures, caseLogFields, academics: deptAcademics,
    clinicalWorkCategories, academicLogbook, label } = useDepartment();
  const {
    menteeLogs, setMenteeLogs,
    menteeProgress, setMenteeProgress,
    menteeProgressError, setMenteeProgressError,
    menteeLoadErrors, setMenteeLoadErrors,
    menteeLogsLoading, setMenteeLogsLoading,
    menteePostings, setMenteePostings,
    menteeThesis, setMenteeThesis,
    menteeCerts, setMenteeCerts,
    menteeAwards, setMenteeAwards,
    menteeAssessments, setMenteeAssessments,
    menteeMonthlyAssessments,
    menteeAttendance,
    reviewBusy, setReviewBusy,
    expandedCaseIds, setExpandedCaseIds,
    expandedProcIds, setExpandedProcIds,
    dialogTab, setDialogTab,
    logFilter, setLogFilter,
    showAllCaseBars, setShowAllCaseBars,
    showAllProcBars, setShowAllProcBars,
    showAllAcadBars, setShowAllAcadBars,
    showAllClinicalBars, setShowAllClinicalBars,
  } = inspector;

  const isMobile = useIsMobile();
  const mobileHeading = React.useRef<HTMLHeadingElement>(null);
  const overviewTitle = React.useRef<HTMLHeadingElement>(null);
  const shouldFocusView = React.useRef(false);

  React.useEffect(() => {
    if (!isMobile || !selectedMentee || !shouldFocusView.current) return;
    shouldFocusView.current = false;
    const heading = dialogTab === "progress" ? overviewTitle.current : mobileHeading.current;
    heading?.focus();
  }, [dialogTab, isMobile, selectedMentee]);

  const categories: LogbookCategory[] = [
    ...(!config?.enabledFeatures?.hideCaseLogs ? [{ value: "case-logs", label: "Clinical Case Logs" } as const] : []),
    ...(!config?.enabledFeatures?.hideProcedureLogs ? [{ value: "proc-logs", label: "Procedure Logs" } as const] : []),
    ...(config?.enabledFeatures?.clinicalWorks ? [{ value: "clinical-works", label: "Clinical Work" } as const] : []),
    { value: "acad-logs", label: "Academic Activity" },
    ...(!config?.enabledFeatures?.hidePostings ? [{ value: "postings", label: "Postings" } as const] : []),
    { value: "thesis", label: "Thesis" },
    { value: "certifications", label: "Certifications" },
    ...(config?.enabledFeatures?.awards ? [{ value: "awards", label: "Awards & Achievements" } as const] : []),
    { value: "assessments", label: "Assessments" },
    ...((config?.enabledFeatures?.dailyAttendance || yearlyAttendance)
      ? [{ value: "attendance", label: yearlyAttendance ? "Yearly Attendance" : "Daily Attendance" } as const]
      : []),
  ];
  const activeCategory = categories.find(({ value }) => value === dialogTab);

  function selectInspectorTab(tab: string, filter: LogFilter = null) {
    if (isMobile && tab !== dialogTab) shouldFocusView.current = true;
    setDialogTab(tab);
    setLogFilter(filter);
  }

  const mobileNavigation = isMobile ? { categories, onSelect: selectInspectorTab } : undefined;

  // Each list is shared by its desktop table and its phone cards.
  const caseRows = logFilter?.tab === "case-logs"
    ? (menteeLogs?.caseLogs ?? []).filter((log: any) => log.category === (logFilter as any).category)
    : (menteeLogs?.caseLogs ?? []);
  const clinicalRows = logFilter?.tab === "clinical-works"
    ? (menteeLogs?.clinicalWorkLogs ?? []).filter((log: any) => log.category === (logFilter as any).category)
    : (menteeLogs?.clinicalWorkLogs ?? []);
  const procedureRows = logFilter?.tab === "proc-logs"
    ? (menteeLogs?.procedureLogs ?? []).filter((log: any) =>
      log.procedureName === (logFilter as any).name &&
      log.procedureGroup === (logFilter as any).group
    )
    : (menteeLogs?.procedureLogs ?? []);
  const academicRows = logFilter?.tab === "acad-logs"
    ? (menteeLogs?.academicLogs ?? []).filter((log: any) => log.activityType === (logFilter as any).activityType)
    : (menteeLogs?.academicLogs ?? []);

  const toggleExpanded = (setIds: React.Dispatch<React.SetStateAction<Set<number>>>, id: number) =>
    setIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const renderCaseDetails = (log: CaseLogDetailRecord) => (
    <CaseLogDetails caseLog={log} hideUhid={hideUhid} showReview medicalSummaryCaseFields={Boolean(config?.enabledFeatures?.medicalSummaryCaseFields)} microbiologyCaseFields={microbiologyCaseFields} customFieldDefinitions={caseLogFields} />
  );

  // idPrefix keeps element ids unique between the table row and the phone card.
  const renderProcedureDetails = (log: any, idPrefix: string) => (
    <div className="space-y-4 rounded-xl border border-line-soft bg-white p-4 sm:p-5">
      <section aria-labelledby={`${idPrefix}proc-ctx-${log.id}`}>
        <h4 id={`${idPrefix}proc-ctx-${log.id}`} className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Procedure &amp; patient context</h4>
        {procedureDetailsField ? (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Date</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{formatLogbookDate(log.date)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Procedure name</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.procedureName || <span className="text-helper">Not recorded</span>}</dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Details</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.diagnosis || <span className="text-helper">Not recorded</span>}</dd>
            </div>
          </dl>
        ) : showProcedureDetails ? ((!dynamicProcedureFields || (activeProcedureFields?.length ?? 0) > 0) ? <ProcedureClinicalDetails entry={log} fields={activeProcedureFields} /> : null) : (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Date</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{formatLogbookDate(log.date)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Procedure group</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.procedureGroup || <span className="text-helper">Not recorded</span>}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Procedure name</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.procedureName || <span className="text-helper">Not recorded</span>}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Patient age</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.patientAge || <span className="text-helper">Not recorded</span>}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Patient sex</dt>
              <dd className="mt-1 capitalize whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.sex || <span className="text-helper">Not recorded</span>}</dd>
            </div>
            {!hideUhid && (
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">UHID</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.patientUhid || <span className="text-helper">Not recorded</span>}</dd>
              </div>
            )}
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Competency level</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.competencyLevel ?? log.competencyDeclared ?? <span className="text-helper">Not recorded</span>}</dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Diagnosis</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.diagnosis || <span className="text-helper">Not recorded</span>}</dd>
            </div>
          </dl>
        )}
      </section>
      {/* Show review result when already reviewed */}
      {(log.status !== "pending" || log.facultyRemarks || log.facultyVerifiedLevel || log.reviewedAt) && (
        <section aria-labelledby={`${idPrefix}proc-review-${log.id}`} className="border-t border-line-soft pt-4">
          <h4 id={`${idPrefix}proc-review-${log.id}`} className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Faculty review</h4>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Status</dt>
              <dd className="mt-1 capitalize whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.status || <span className="text-helper">Not recorded</span>}</dd>
            </div>
            {log.facultyVerifiedLevel && (
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Faculty verified level</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.facultyVerifiedLevel}</dd>
              </div>
            )}
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Faculty remarks</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{log.facultyRemarks || <span className="text-helper">None</span>}</dd>
            </div>
            {log.reviewedAt && (
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">Reviewed at</dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{new Date(log.reviewedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
      {/* Inline review action form - only for pending logs the caller is authorised to review */}
      {(log.status === "pending" || (policy?.enrolled && log.status==="verified" && (!log.facultyVerifiedLevel || !log.reviewedAt || !log.reviewedBy))) && (callerIsHod || currentUser?.role === "hod" || log.supervisorId === currentUser?.id) && (
        <ProcedureLogReviewForm
          logId={log.id}
          studentId={selectedMentee.id}
          correction={log.status==="verified"}
          reviewedAt={log.reviewedAt}
          pilot={policy?.enrolled}
          policyLoaded={!!policy}
          competencyLevels={roleChoices}
          procedureExperience={canVerifyCompetency}
          initialCompetency={log.competencyLevel ?? log.competencyDeclared}
          onDone={async () => {
            setMenteeLogsLoading(true);
            try {
              const logs = await apiGet(`/api/students/${selectedMentee.id}/logs`);
              setMenteeLogs(logs);
              const progress = await apiGet(`/api/students/${selectedMentee.id}/progress`);
              setMenteeProgress(progress as MenteeProgress);
              await fetchProfessorData();
            } catch {
              setMenteeLoadErrors((prev) => ({ ...prev, logs: "Failed to reload logs after review" }));
            } finally {
              setMenteeLogsLoading(false);
            }
            setExpandedProcIds(new Set());
          }}
        />
      )}
    </div>
  );

  return (
    <ResponsiveModal open={!!selectedMentee} onOpenChange={() => {
      onClose();
      setLogFilter(null);
      setDialogTab("progress");
    }}>
      <ResponsiveModalContent className="fp-logbook-inspector sm:max-w-[900px] max-h-[85vh] overflow-y-auto bg-white">
        {selectedMentee && (
          <div className="space-y-4">
            {isMobile && (
              <ResponsiveModalHeader className="fp-logbook-mobile-header">
                <div className="fp-logbook-top">
                  {activeCategory ? (
                    <button type="button" className="fp-logbook-back" onClick={() => selectInspectorTab("progress")}>
                      <ArrowLeft size={20} aria-hidden="true" /> Back to logbook
                    </button>
                  ) : (
                    <ResponsiveModalTitle className="fp-logbook-title" ref={overviewTitle} tabIndex={-1}>
                      Resident logbook
                    </ResponsiveModalTitle>
                  )}
                  <ResponsiveModalClose asChild>
                    <button type="button" className="fp-icon-btn" aria-label="Close resident logbook">
                      <X size={20} aria-hidden="true" />
                    </button>
                  </ResponsiveModalClose>
                </div>
                {activeCategory && (
                  <>
                    <ResponsiveModalTitle className="sr-only">Resident logbook</ResponsiveModalTitle>
                    <h2 className="fp-logbook-title" ref={mobileHeading} tabIndex={-1}>{activeCategory.label}</h2>
                  </>
                )}
                <div className="fp-logbook-resident fp-feature">
                  <div className="min-w-0">
                    <p className="fp-resident-name">{selectedMentee.name}</p>
                    <ResponsiveModalDescription className="fp-resident-registration">
                      Registration: {selectedMentee.registrationNumber}
                    </ResponsiveModalDescription>
                  </div>
                  {!config?.enabledFeatures?.hideTrainingTargets && typeof selectedMentee.overallCompletion === "number" && Number.isFinite(selectedMentee.overallCompletion) && (
                    <ResidentProgressRing value={selectedMentee.overallCompletion} />
                  )}
                </div>
              </ResponsiveModalHeader>
            )}
            {!isMobile && (
              <>
                <ResponsiveModalHeader className="border-b border-line-soft pb-3">
                  <ResponsiveModalTitle className="text-ink flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <BookOpen className="h-5 w-5 text-forest" /> Logbook Record: {selectedMentee.name}
                    </span>
                  </ResponsiveModalTitle>
                  <ResponsiveModalDescription className="text-helper">
                    Registration: {selectedMentee.registrationNumber}
                  </ResponsiveModalDescription>
                </ResponsiveModalHeader>

                {!config?.enabledFeatures?.hideTrainingTargets && selectedMentee.overallCompletion !== null && selectedMentee.overallCompletion !== undefined && (
                  <div className="bg-mist p-4 rounded-xl space-y-2 border border-line-soft">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-ink">Overall MCI Requirement Completion</span>
                      <span className="font-bold text-forest"><DemoCount value={selectedMentee.overallCompletion} suffix="%" /></span>
                    </div>
                    <DemoProgress value={selectedMentee.overallCompletion} className="h-2" />
                  </div>
                )}

              </>
            )}

            <Tabs value={dialogTab} onValueChange={selectInspectorTab} className="w-full">
              <TabsList className="fp-logbook-desktop-tabs bg-sage p-1 rounded-lg w-full h-auto flex flex-nowrap sm:flex-wrap justify-start overflow-x-auto gap-1">
                <TabsTrigger value="progress" className="text-xs whitespace-nowrap">Training Progress</TabsTrigger>
                {categories.map(({ value, label }) => (
                  <TabsTrigger key={value} value={value} className="text-xs whitespace-nowrap">{label}</TabsTrigger>
                ))}
              </TabsList>

              {/* ── Progress Tab ─────────────────────────────────────────── */}
              <TabsContent value="progress" data-tour="faculty-student-progress" className="fp-logbook-overview pt-3">
                {menteeLogsLoading ? (
                  <div className="flex h-32 items-center justify-center">
                    <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
                  </div>
                ) : menteeProgressError ? (
                  /* ── Error state — never show zeros on fetch failure ── */
                  <MochiFetchError
                    title="Failed to load progress data"
                    message={menteeProgressError}
                    retrying={menteeLogsLoading}
                    scope="professor-mentee-progress"
                    className="min-h-0"
                    onRetry={() => {
                      if (!selectedMentee) return;
                      // Capture the mentee at click time so a navigation
                      // away during the async fetch cannot write stale state.
                      const menteeIdAtClick = selectedMentee.id;
                      setMenteeProgressError(null);
                      setMenteeLogsLoading(true);
                      (async () => {
                        try {
                          const logs = await apiGet(`/api/students/${menteeIdAtClick}/logs`);
                          if (selectedMentee?.id === menteeIdAtClick) {
                            setMenteeLogs(logs);
                            setMenteeLoadErrors(({ logs: _cleared, ...rest }) => rest);
                          }
                        } catch {
                          // Toast already shown by the original effect; keep the tables' error visible.
                          if (selectedMentee?.id === menteeIdAtClick) {
                            setMenteeLoadErrors((current) => ({ ...current, logs: "Could not load this student's logs. Close and reopen to try again." }));
                          }
                        }
                        try {
                          const progress = await apiGet(`/api/students/${menteeIdAtClick}/progress`);
                          if (selectedMentee?.id === menteeIdAtClick) setMenteeProgress(progress as MenteeProgress);
                        } catch (err: any) {
                          if (selectedMentee?.id === menteeIdAtClick) {
                            setMenteeProgressError(err?.message || "Failed to load progress data");
                          }
                        }
                        if (selectedMentee?.id === menteeIdAtClick) setMenteeLogsLoading(false);
                      })();
                    }}
                  />
                ) : menteeProgress ? (
                  <ProgressTabContent studentId={selectedMentee.id}
                    progress={menteeProgress}
                    deptCaseCategories={deptCaseCategories}
                    deptProcedures={deptProcedures}
                    deptAcademics={deptAcademics}
                    deptClinicalCategories={clinicalWorkCategories}
                    features={config?.enabledFeatures ?? {}}
                    showAllClinicalBars={showAllClinicalBars}
                    setShowAllClinicalBars={setShowAllClinicalBars}
                    showAllCaseBars={showAllCaseBars}
                    setShowAllCaseBars={setShowAllCaseBars}
                    showAllProcBars={showAllProcBars}
                    setShowAllProcBars={setShowAllProcBars}
                    showAllAcadBars={showAllAcadBars}
                    setShowAllAcadBars={setShowAllAcadBars}
                    mobileNavigation={mobileNavigation}
                    usesLegacyProcedureTargets={isDemoMode() || policy?.enrolled === false}
                    onBarClick={(filter) => selectInspectorTab(filter?.tab ?? "case-logs", filter)}
                  />
                ) : (
                  /* ── Empty state before load completes ── */
                  <div className="flex h-32 items-center justify-center">
                    <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
                  </div>
                )}
                {mobileNavigation && !menteeLogsLoading && menteeProgressError && (
                  <LogbookCategoryCards {...mobileNavigation} />
                )}
              </TabsContent>

              {/* ── Clinical Case Logs Tab ───────────────────────────────── */}
              <TabsContent value="case-logs" className="fp-logbook-entries pt-3">
                {logFilter?.tab === "case-logs" && (
                  <FilterBanner
                    label={logFilter.label}
                    onClear={() => setLogFilter(null)}
                    progressCount={
                      menteeProgress?.caseCategories.find(
                        (c) => c.value === (logFilter as any).category
                      )
                    }
                    filteredCount={
                      (menteeLogs?.caseLogs ?? []).filter((log: any) =>
                        log.category === (logFilter as any).category
                      ).length
                    }
                    callerIsHod={callerIsHod}
                  />
                )}
                {menteeLogsLoading ? (
                  <div className="flex h-32 items-center justify-center"><div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" /></div>
                ) : (
                  <>
                  <div className="fp-logbook-mobile-records space-y-3 md:hidden">
                    {menteeLoadErrors.logs ? (
                      <MobileRecordError message={menteeLoadErrors.logs} action={askMochiButton} />
                    ) : !caseRows.length ? (
                      <MobileRecordEmpty>No case logs found.</MobileRecordEmpty>
                    ) : caseRows.map((log: CaseLogDetailRecord & { id: number }) => {
                      const expanded = expandedCaseIds.has(log.id);
                      return (
                        <MobileRecordCard
                          key={log.id}
                          title={log.diagnosisFinal}
                          subtitle={formatLogbookDate(log.date)}
                          badge={log.status ? renderLogStatusBadge(log.status) : <Badge variant="outline">Unknown status</Badge>}
                          fields={[
                            !hideUhid && [label("caseLog.caseId"), log.patientUhid || "—"],
                            log.patientAge?.trim() || log.patientGender?.trim()
                              ? [
                                  "Patient Info",
                                  [log.patientAge?.trim(), log.patientGender?.trim()].filter(Boolean).join(" / "),
                                ]
                              : false,
                          ]}
                        >
                          <Button type="button" variant="outline" className="min-h-[44px] w-full text-xs" aria-expanded={expanded}
                            aria-controls={`m-case-details-${log.id}`}
                            onClick={() => toggleExpanded(setExpandedCaseIds, log.id)}>
                            {expanded ? "Hide details" : "View details"}
                          </Button>
                          {expanded && <div id={`m-case-details-${log.id}`} className="[&_button]:min-h-[44px]">{renderCaseDetails(log)}</div>}
                        </MobileRecordCard>
                      );
                    })}
                  </div>
                  <div className="hidden md:block">
                  <Table>
                    <TableHeader className="bg-mist">
                      <TableRow>
                        <TableHead className="text-xs font-semibold">Date</TableHead>
                        <TableHead className="text-xs font-semibold">Diagnosis</TableHead>
                        <TableHead className="text-xs font-semibold">{hideUhid ? "Patient Info" : `${label("caseLog.caseId")} & Info`}</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(() => {
                        const rows = caseRows;
                        if (menteeLoadErrors.logs) {
                          return (
                            <TableRow>
                              <TableCell colSpan={4} role="alert" className="text-center text-sm font-medium text-status-foreground py-6">
                                <div className="flex flex-wrap items-center justify-center gap-2">
                                  <span>{menteeLoadErrors.logs}</span>
                                  {askMochiButton}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        }
                        if (!rows.length) {
                          return <TableRow><TableCell colSpan={4} className="text-center text-sm text-helper py-6">No case logs found.</TableCell></TableRow>;
                        }
                        return rows.map((log: CaseLogDetailRecord & { id: number }) => {
                          const expanded = expandedCaseIds.has(log.id);
                          return (
                            <React.Fragment key={log.id}>
                              <TableRow>
                                <TableCell className="text-xs font-medium">{formatLogbookDate(log.date)}</TableCell>
                                <TableCell className="text-xs font-bold text-ink">{log.diagnosisFinal}</TableCell>
                                <TableCell className="text-xs text-soft-ink">
                                  {!hideUhid && <p className="font-semibold text-forest">{log.patientUhid || "—"}</p>}
                                  <p>{log.patientAge} / {log.patientGender}</p>
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="flex items-center justify-end gap-2">
                                    {log.status ? renderLogStatusBadge(log.status) : <Badge variant="outline">Unknown status</Badge>}
                                    <Button type="button" size="sm" variant="outline" aria-expanded={expanded}
                                      aria-controls={`case-details-${log.id}`}
                                      onClick={() => toggleExpanded(setExpandedCaseIds, log.id)}>
                                      {expanded ? "Hide details" : "View details"}
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                              {expanded && <TableRow><TableCell id={`case-details-${log.id}`} colSpan={4} className="bg-slate-50 p-3">
                                {renderCaseDetails(log)}
                              </TableCell></TableRow>}
                            </React.Fragment>
                          );
                        });
                      })()}
                    </TableBody>
                  </Table>
                  </div>
                  </>
                )}
              </TabsContent>

              {/* ── Clinical Works Tab ───────────────────────────────────── */}
              <TabsContent value="clinical-works" className="fp-logbook-entries pt-3">
                {logFilter?.tab === "clinical-works" && (
                  <FilterBanner
                    label={logFilter.label}
                    onClear={() => setLogFilter(null)}
                    progressCount={menteeProgress?.clinicalWorks?.find((c) => c.value === (logFilter as any).category)}
                    filteredCount={(menteeLogs?.clinicalWorkLogs ?? []).filter((log: any) =>
                      log.category === (logFilter as any).category && log.status !== "rejected").length}
                    callerIsHod={callerIsHod}
                  />
                )}
                {menteeLogsLoading ? (
                  <div className="flex h-32 items-center justify-center"><div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" /></div>
                ) : (
                  <>
                  <div className="fp-logbook-mobile-records space-y-3 md:hidden">
                    {menteeLoadErrors.logs ? (
                      <MobileRecordError message={menteeLoadErrors.logs} action={askMochiButton} />
                    ) : !clinicalRows.length ? (
                      <MobileRecordEmpty>No clinical work found.</MobileRecordEmpty>
                    ) : clinicalRows.map((log: any) => (
                      <MobileRecordCard
                        key={log.id}
                        title={clinicalNames.get(log.category) ?? log.category}
                        subtitle={<>
                          {log.subType && <p>{clinicalNames.get(log.subType) ?? log.subType}</p>}
                          <p>{formatLogbookDate(log.date)}</p>
                        </>}
                        badge={renderLogStatusBadge(log.status)}
                        fields={[
                          !hideUhid && ["Case No.", log.caseNumber],
                          typeof log.patientAge === "string" && log.patientAge.trim() || typeof log.patientSex === "string" && log.patientSex.trim()
                            ? ["Patient Info", <span className="capitalize">{[log.patientAge, log.patientSex]
                                .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
                                .join(" / ")}</span>]
                            : false,
                        ]}
                      />
                    ))}
                  </div>
                  <div className="hidden md:block">
                  <Table>
                    <TableHeader className="bg-mist">
                      <TableRow>
                        <TableHead className="text-xs font-semibold">Date</TableHead>
                        <TableHead className="text-xs font-semibold">Category</TableHead>
                        <TableHead className="text-xs font-semibold">{hideUhid ? "Patient Info" : "Case No. & Info"}</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(() => {
                        const rows = clinicalRows;
                        if (menteeLoadErrors.logs) {
                          return (
                            <TableRow>
                              <TableCell colSpan={4} role="alert" className="text-center text-sm font-medium text-status-foreground py-6">
                                <div className="flex flex-wrap items-center justify-center gap-2">
                                  <span>{menteeLoadErrors.logs}</span>
                                  {askMochiButton}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        }
                        if (!rows.length) {
                          return <TableRow><TableCell colSpan={4} className="text-center text-sm text-helper py-6">No clinical work found.</TableCell></TableRow>;
                        }
                        return rows.map((log: any) => (
                          <TableRow key={log.id}>
                            <TableCell className="text-xs font-medium">{formatLogbookDate(log.date)}</TableCell>
                            <TableCell className="text-xs">
                              <p className="font-bold text-ink">{clinicalNames.get(log.category) ?? log.category}</p>
                              {log.subType && <p className="text-helper">{clinicalNames.get(log.subType) ?? log.subType}</p>}
                            </TableCell>
                            <TableCell className="text-xs text-soft-ink">
                              {!hideUhid && <p className="font-semibold text-forest">{log.caseNumber}</p>}
                              <p className="capitalize">{log.patientAge} / {log.patientSex}</p>
                            </TableCell>
                            <TableCell className="text-right">{renderLogStatusBadge(log.status)}</TableCell>
                          </TableRow>
                        ));
                      })()}
                    </TableBody>
                  </Table>
                  </div>
                  </>
                )}
              </TabsContent>

              {/* ── Procedure Logs Tab ───────────────────────────────────── */}
              <TabsContent value="proc-logs" className="fp-logbook-entries pt-3">
                {logFilter?.tab === "proc-logs" && (
                  <FilterBanner
                    label={logFilter.label}
                    onClear={() => setLogFilter(null)}
                    progressCount={
                      menteeProgress?.procedures.find(
                        (p) => p.group === (logFilter as any).group && p.name === (logFilter as any).name
                      )
                    }
                    filteredCount={
                      (menteeLogs?.procedureLogs ?? []).filter((log: any) =>
                        log.procedureName === (logFilter as any).name &&
                        log.procedureGroup === (logFilter as any).group
                      ).length
                    }
                    callerIsHod={callerIsHod}
                  />
                )}
                {menteeLogsLoading ? (
                  <div className="flex h-32 items-center justify-center"><div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" /></div>
                ) : (
                  <>
                  <div className="fp-logbook-mobile-records space-y-3 md:hidden">
                    {menteeLoadErrors.logs ? (
                      <MobileRecordError message={menteeLoadErrors.logs} action={askMochiButton} />
                    ) : !procedureRows.length ? (
                      <MobileRecordEmpty>No procedure logs found.</MobileRecordEmpty>
                    ) : procedureRows.map((log: any) => {
                      const expanded = expandedProcIds.has(log.id);
                      return (
                        <MobileRecordCard
                          key={log.id}
                          title={log.procedureName}
                          badge={renderLogStatusBadge(log.status)}
                          fields={[
                            !hideUhid && [label("caseLog.caseId"), log.patientUhid || "—"],
                            ["Age", log.patientAge],
                            ["Competency", log.competencyLevel ?? log.competencyDeclared],
                          ]}
                        >
                          <Button type="button" variant="outline" className="min-h-[44px] w-full text-xs" aria-expanded={expanded}
                            aria-controls={`m-proc-details-${log.id}`}
                            onClick={() => toggleExpanded(setExpandedProcIds, log.id)}>
                            {expanded ? "Hide details" : "View details"}
                          </Button>
                          {expanded && <div id={`m-proc-details-${log.id}`} className="[&_button]:min-h-[44px]">{renderProcedureDetails(log, "m-")}</div>}
                        </MobileRecordCard>
                      );
                    })}
                  </div>
                  <div className="hidden md:block">
                  <Table>
                    <TableHeader className="bg-mist">
                      <TableRow>
                        <TableHead className="text-xs font-semibold">Procedure Name</TableHead>
                        <TableHead className="text-xs font-semibold">{hideUhid ? "Age" : `${label("caseLog.caseId")} & Age`}</TableHead>
                        <TableHead className="text-xs font-semibold">Competency</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(() => {
                        const rows = procedureRows;
                        if (menteeLoadErrors.logs) {
                          return (
                            <TableRow>
                              <TableCell colSpan={4} role="alert" className="text-center text-sm font-medium text-status-foreground py-6">
                                <div className="flex flex-wrap items-center justify-center gap-2">
                                  <span>{menteeLoadErrors.logs}</span>
                                  {askMochiButton}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        }
                        if (!rows.length) {
                          return <TableRow><TableCell colSpan={4} className="text-center text-sm text-helper py-6">No procedure logs found.</TableCell></TableRow>;
                        }
                        return rows.map((log: any) => {
                          const expanded = expandedProcIds.has(log.id);
                          return (
                            <React.Fragment key={log.id}>
                              <TableRow>
                                <TableCell className="text-xs font-bold text-ink">{log.procedureName}</TableCell>
                                <TableCell className="text-xs text-soft-ink">
                                  {!hideUhid && <p className="font-semibold text-forest">{log.patientUhid || "—"}</p>}
                                  <p>{log.patientAge}</p>
                                </TableCell>
                                <TableCell className="text-xs text-forest font-semibold">{log.competencyLevel ?? log.competencyDeclared}</TableCell>
                                <TableCell className="text-right">
                                  <div className="flex items-center justify-end gap-2">
                                    {renderLogStatusBadge(log.status)}
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      aria-expanded={expanded}
                                      aria-controls={`proc-details-${log.id}`}
                                      onClick={() => toggleExpanded(setExpandedProcIds, log.id)}
                                    >
                                      {expanded ? "Hide details" : "View details"}
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                              {expanded && (
                                <TableRow>
                                  <TableCell id={`proc-details-${log.id}`} colSpan={4} className="bg-mist p-3">
                                    {renderProcedureDetails(log, "")}
                                  </TableCell>
                                </TableRow>
                              )}
                            </React.Fragment>
                          );
                        });
                      })()}
                    </TableBody>
                  </Table>
                  </div>
                  </>
                )}
              </TabsContent>

              {/* ── Academic Activity Tab ────────────────────────────────── */}
              <TabsContent value="acad-logs" className="fp-logbook-entries pt-3">
                {logFilter?.tab === "acad-logs" && (
                  <FilterBanner
                    label={logFilter.label}
                    onClear={() => setLogFilter(null)}
                    progressCount={
                      menteeProgress?.academics.find(
                        (a) => a.value === (logFilter as any).activityType
                      )
                    }
                    filteredCount={
                      (menteeLogs?.academicLogs ?? []).filter((log: any) =>
                        log.activityType === (logFilter as any).activityType
                      ).length
                    }
                    callerIsHod={callerIsHod}
                  />
                )}
                {menteeLogsLoading ? (
                  <div className="flex h-32 items-center justify-center"><div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" /></div>
                ) : (
                  <>
                  <div className="fp-logbook-mobile-records space-y-3 md:hidden">
                    {menteeLoadErrors.logs ? (
                      <MobileRecordError message={menteeLoadErrors.logs} action={askMochiButton} />
                    ) : !academicRows.length ? (
                      <MobileRecordEmpty>No academic logs found.</MobileRecordEmpty>
                    ) : academicRows.map((log: any) => (
                      <MobileRecordCard
                        key={log.id}
                        title={log.topic}
                        subtitle={academicSectionName(academicLogbook, log.activityType)}
                        badge={renderLogStatusBadge(log.status)}
                      >
                        <div className="whitespace-pre-wrap break-words text-xs text-ink">
                          <AcademicRecordDetails activityType={log.activityType} description={log.description} presentationType={log.presentationType} />
                        </div>
                      </MobileRecordCard>
                    ))}
                  </div>
                  <div className="hidden md:block">
                  <Table>
                    <TableHeader className="bg-mist">
                      <TableRow>
                        <TableHead className="text-xs font-semibold">Type</TableHead>
                        <TableHead className="text-xs font-semibold">Topic</TableHead>
                        <TableHead className="text-xs font-semibold text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(() => {
                        const rows = academicRows;
                        if (menteeLoadErrors.logs) {
                          return (
                            <TableRow>
                              <TableCell colSpan={3} role="alert" className="text-center text-sm font-medium text-status-foreground py-6">
                                <div className="flex flex-wrap items-center justify-center gap-2">
                                  <span>{menteeLoadErrors.logs}</span>
                                  {askMochiButton}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        }
                        if (!rows.length) {
                          return <TableRow><TableCell colSpan={3} className="text-center text-sm text-helper py-6">No academic logs found.</TableCell></TableRow>;
                        }
                        return rows.map((log: any) => (
                          <TableRow key={log.id}>
                            <TableCell className="text-xs font-semibold">{academicSectionName(academicLogbook, log.activityType)}</TableCell>
                            <TableCell className="whitespace-pre-wrap text-xs text-ink">{log.topic}
                              <AcademicRecordDetails activityType={log.activityType} description={log.description} presentationType={log.presentationType} />
                            </TableCell>
                            <TableCell className="text-right">
                              {renderLogStatusBadge(log.status)}
                            </TableCell>
                          </TableRow>
                        ));
                      })()}
                    </TableBody>
                  </Table>
                  </div>
                  </>
                )}
              </TabsContent>

              {/* ── Postings Tab ──────────────────────────────────────────── */}
              {!config?.enabledFeatures?.hidePostings && (
              <TabsContent value="postings" className="fp-logbook-entries pt-3">
                {menteeLoadErrors.postings ? (
                  <div className="flex flex-wrap items-center justify-center gap-2 py-6 text-center">
                    <p role="alert" className="text-sm font-medium text-status-foreground">{menteeLoadErrors.postings}</p>
                    {askMochiButton}
                  </div>
                ) : menteePostings.length === 0 ? (
                  <p className="text-sm text-helper py-6 text-center">No postings visible to you (either none logged or none assigned to you as supervisor).</p>
                ) : (
                  <div className="space-y-3">
                    {menteePostings.map((posting: any) => (
                      <div key={posting.id} className="fp-logbook-entry rounded-xl border border-line-soft bg-white p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-ink text-sm">{posting.ward}</p>
                            <p className="text-xs text-helper mt-0.5">{formatLogbookDate(posting.startDate)} – {formatLogbookDate(posting.endDate)}</p>
                            {posting.facultyRemarks && (
                              <p className="mt-1 text-xs text-soft-ink italic">Remarks: {posting.facultyRemarks}</p>
                            )}
                          </div>
                          <span data-logbook-status={posting.status} className={`shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            posting.status === "verified" ? "bg-status text-status-foreground" :
                            posting.status === "rejected" ? "bg-status text-status-foreground" :
                            "bg-status text-status-foreground"
                          }`}>{posting.status === "verified" ? "Verified" : posting.status === "rejected" ? "Rejected" : "Pending"}</span>
                        </div>
                        {config?.enabledFeatures?.postingAttachments === true && !isDemoMode() && (
                          isHodUser || posting.supervisorId === currentUser?.id
                        ) && (
                          <div className="mt-3">
                            <PostingAttachments studentId={selectedMentee.id} postingId={posting.id} />
                          </div>
                        )}
                        <PostingReviewForm
                          posting={posting}
                          studentId={selectedMentee.id}
                          busy={reviewBusy}
                          onDone={async () => {
                            setReviewBusy(true);
                            try {
                              const resp = await apiGet(`/api/students/${selectedMentee.id}/postings`);
                              setMenteePostings(resp.data || []);
                            } finally { setReviewBusy(false); }
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>
              )}

              {/* ── Awards Tab ────────────────────────────────────────────── */}
              {config?.enabledFeatures?.awards && (
                <TabsContent value="awards" className="fp-logbook-entries pt-3">
                  {menteeLoadErrors.awards ? (
                    <div className="flex flex-wrap items-center justify-center gap-2 py-6 text-center">
                      <p role="alert" className="text-sm font-medium text-status-foreground">{menteeLoadErrors.awards}</p>
                      {askMochiButton}
                    </div>
                  ) : menteeAwards.length === 0 ? (
                    <p className="text-sm text-helper py-6 text-center">No awards visible to you (either none logged or none assigned to you as supervisor).</p>
                  ) : (
                    <div className="space-y-3">
                      {menteeAwards.map((award: any) => (
                        <div key={award.id} className="fp-logbook-entry rounded-xl border border-line-soft bg-white p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-semibold text-ink text-sm">{award.description}</p>
                              <p className="text-xs text-helper mt-0.5">{formatLogbookDate(award.date)}</p>
                              {award.facultyRemarks && (
                                <p className="mt-1 text-xs text-soft-ink italic">Remarks: {award.facultyRemarks}</p>
                              )}
                            </div>
                            <span data-logbook-status={award.status} className={`shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              award.status === "verified" ? "bg-status text-status-foreground" :
                              award.status === "rejected" ? "bg-status text-status-foreground" :
                              "bg-status text-status-foreground"
                            }`}>{award.status === "verified" ? "Verified" : award.status === "rejected" ? "Rejected" : "Pending"}</span>
                          </div>
                          <AwardReviewForm
                            award={award}
                            studentId={selectedMentee.id}
                            busy={reviewBusy}
                            onDone={async () => {
                              setReviewBusy(true);
                              try {
                                const resp = await apiGet(`/api/students/${selectedMentee.id}/awards`);
                                setMenteeAwards(resp.data || []);
                              } finally { setReviewBusy(false); }
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>
              )}

              {/* ── Thesis Tab ────────────────────────────────────────────── */}
              <TabsContent value="thesis" className="fp-logbook-entries pt-3">
                {menteeLoadErrors.thesis ? (
                  <div className="flex flex-wrap items-center justify-center gap-2 py-6 text-center">
                    <p role="alert" className="text-sm font-medium text-status-foreground">{menteeLoadErrors.thesis}</p>
                    {askMochiButton}
                  </div>
                ) : !menteeThesis ? (
                  <p className="text-sm text-helper py-6 text-center">No thesis recorded yet, or this student's thesis is not assigned to you as guide.</p>
                ) : (
                  <div className="space-y-4">
                    <div className="fp-logbook-entry rounded-xl border border-line-soft bg-white p-4">
                      <p className="font-semibold text-ink text-sm">{menteeThesis.thesisTitle}</p>
                      {menteeThesis.facultyRemarks && (
                        <p className="mt-1 text-xs text-soft-ink italic">Remarks: {menteeThesis.facultyRemarks}</p>
                      )}
                      <div className="mt-3 grid grid-cols-3 gap-3">
                        {[
                          ["Protocol", menteeThesis.protocolStatus, "protocolStatus"],
                          ["Mid-Term", menteeThesis.midTermStatus, "midTermStatus"],
                          ["Final Submission", menteeThesis.finalSubmissionStatus, "finalSubmissionStatus"],
                        ].map(([label, status, field]) => (
                          <div key={field} className="text-center rounded-lg border border-line-soft p-2">
                            <p className="text-[10px] font-semibold text-helper uppercase tracking-wide">{label}</p>
                            <span className={`inline-block mt-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              status === "approved" ? "bg-status text-status-foreground" :
                              status === "submitted" ? "bg-sage text-forest" :
                              "bg-status text-status-foreground"
                            }`}>{String(status).charAt(0).toUpperCase() + String(status).slice(1)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <ThesisReviewForm
                      thesis={menteeThesis}
                      studentId={selectedMentee.id}
                      busy={reviewBusy}
                      onDone={async () => {
                        setReviewBusy(true);
                        try {
                          const resp = await apiGet(`/api/students/${selectedMentee.id}/thesis`);
                          setMenteeThesis(resp.data || null);
                        } finally { setReviewBusy(false); }
                      }}
                    />
                  </div>
                )}
              </TabsContent>

              {/* ── Certifications Tab ────────────────────────────────────── */}
              <TabsContent value="certifications" className="fp-logbook-entries pt-3">
                {menteeLoadErrors.certifications ? (
                  <div className="flex flex-wrap items-center justify-center gap-2 py-6 text-center">
                    <p role="alert" className="text-sm font-medium text-status-foreground">{menteeLoadErrors.certifications}</p>
                    {askMochiButton}
                  </div>
                ) : menteeCerts.length === 0 ? (
                  <p className="text-sm text-helper py-6 text-center">No certifications visible to you (this student may not be your direct mentee).</p>
                ) : (
                  <div className="space-y-3">
                    {menteeCerts.map((cert: any) => (
                      <div key={cert.id} className="fp-logbook-entry rounded-xl border border-line-soft bg-white p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-ink text-sm">{cert.title}</p>
                            <p className="text-xs text-helper mt-0.5">{cert.provider} · Issued {formatLogbookDate(cert.issueDate)}</p>
                            {cert.certificateFileType ? (
                              <button type="button" className="text-xs text-forest hover:underline mt-0.5 inline-block"
                                onClick={() => openCertificateFile(selectedMentee.id, cert.id).catch((err: any) => toast.error(err?.message || "Unable to open certificate"))}>View certificate ↗</button>
                            ) : cert.certificateUrl ? (
                              <a href={cert.certificateUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-forest hover:underline mt-0.5 inline-block">View certificate ↗</a>
                            ) : (
                              <span className="text-xs text-helper mt-0.5 inline-block">No file attached</span>
                            )}
                            {cert.facultyRemarks && (
                              <p className="mt-1 text-xs text-soft-ink italic">Remarks: {cert.facultyRemarks}</p>
                            )}
                          </div>
                          <span data-logbook-status={cert.status} className={`shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            cert.status === "verified" ? "bg-status text-status-foreground" :
                            cert.status === "rejected" ? "bg-status text-status-foreground" :
                            "bg-status text-status-foreground"
                          }`}>{cert.status === "verified" ? "Verified" : cert.status === "rejected" ? "Rejected" : "Pending"}</span>
                        </div>
                        <CertReviewForm
                          cert={cert}
                          studentId={selectedMentee.id}
                          busy={reviewBusy}
                          onDone={async () => {
                            setReviewBusy(true);
                            try {
                              const resp = await apiGet(`/api/students/${selectedMentee.id}/certifications`);
                              setMenteeCerts(Array.isArray(resp) ? resp : []);
                            } finally { setReviewBusy(false); }
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>

              {/* ── Assessments Tab ─────────────────────────────────────────── */}
              <TabsContent value="assessments" className="fp-logbook-entries pt-3 space-y-5">
                {monthlyAssessmentEnabled && (
                  <div className="fp-logbook-entry rounded-xl border border-line-soft bg-white p-4 space-y-3">
                    <div>
                      <h4 className="text-sm font-semibold text-ink">Monthly Evaluations (Criteria A–I)</h4>
                      <p className="text-xs text-helper">Month-by-month 0–4 evaluation matrix recorded by faculty or HOD.</p>
                    </div>
                    {menteeLoadErrors.monthlyAssessments ? (
                      <div className="flex flex-wrap items-center justify-center gap-2 py-4 text-center">
                        <p role="alert" className="text-sm font-medium text-status-foreground">{menteeLoadErrors.monthlyAssessments}</p>
                        {askMochiButton}
                      </div>
                    ) : (
                      <MonthlyAssessmentMatrix assessments={menteeMonthlyAssessments} />
                    )}
                  </div>
                )}

                {menteeLoadErrors.assessments ? (
                  <div className="flex flex-wrap items-center justify-center gap-2 py-6 text-center">
                    <p role="alert" className="text-sm font-medium text-status-foreground">{menteeLoadErrors.assessments}</p>
                    {askMochiButton}
                  </div>
                ) : menteeAssessments.length === 0 ? (
                  <p className="text-sm text-helper py-6 text-center">No assessments found for this student.</p>
                ) : (
                  <div className="space-y-4">
                    {menteeAssessments.map((assessment: any) => (
                      <div key={assessment.id} className="fp-logbook-entry rounded-xl border border-line-soft bg-white p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-ink text-sm">{assessment.examName}</p>
                            <p className="text-xs text-helper mt-0.5">{assessment.type === "annual" ? "Annual" : "Quarterly"} · {formatLogbookDate(assessment.date)}</p>
                            <p className="mt-1 text-xs font-medium text-forest">Assessor ID: {assessment.assessorId}</p>
                          </div>
                          <span className="shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold bg-sage text-ink">
                            {assessment.marks} / 100
                          </span>
                        </div>
                        <AssessmentEditForm
                          assessment={assessment}
                          studentId={selectedMentee.id}
                          busy={reviewBusy}
                          onDone={async () => {
                            setReviewBusy(true);
                            try {
                              const resp = await apiGet(`/api/students/${selectedMentee.id}/assessments`);
                              setMenteeAssessments(Array.isArray(resp) ? resp : (resp?.data || []));
                            } finally { setReviewBusy(false); }
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>

              {/* ── Attendance Tab ─────────────────────────────────────── */}
              <TabsContent value="attendance" className="fp-logbook-entries pt-3">
                {menteeLogsLoading ? (
                  <div className="flex h-32 items-center justify-center">
                    <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
                  </div>
                ) : yearlyAttendance ? (
                  <div className="space-y-4">
                    {(() => {
                      const y1 = menteeAttendance.find((a: any) => a.date === "YEAR_1");
                      const y2 = menteeAttendance.find((a: any) => a.date === "YEAR_2");
                      const y3 = menteeAttendance.find((a: any) => a.date === "YEAR_3");
                      const p1 = y1?.clockIn ? parseFloat(y1.clockIn) : null;
                      const p2 = y2?.clockIn ? parseFloat(y2.clockIn) : null;
                      const p3 = y3?.clockIn ? parseFloat(y3.clockIn) : null;
                      const valid = [p1, p2, p3].filter((p): p is number => p !== null && !isNaN(p));
                      const avg = valid.length > 0 ? (valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(1) : "—";
                      const rows = [
                        { year: "Year 1", pct: p1, rec: y1 },
                        { year: "Year 2", pct: p2, rec: y2 },
                        { year: "Year 3", pct: p3, rec: y3 },
                      ];
                      return (
                        <>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            {rows.map(({ year, pct }) => (
                              <div key={year} className="p-3.5 bg-mist border border-line-soft rounded-xl">
                                <span className="text-[11px] font-semibold text-helper uppercase tracking-wide">{year}</span>
                                <p className="text-xl font-bold text-ink mt-1">{pct !== null ? `${pct}%` : "—"}</p>
                              </div>
                            ))}
                            <div className="p-3.5 bg-mist border border-line-soft rounded-xl">
                              <span className="text-[11px] font-semibold text-forest uppercase tracking-wide">Average</span>
                              <p className="text-xl font-bold text-forest mt-1">{avg}{avg !== "—" ? "%" : ""}</p>
                            </div>
                          </div>
                          <div className="fp-logbook-mobile-records space-y-3 md:hidden">
                            {menteeLoadErrors.attendance ? (
                              <MobileRecordError message={menteeLoadErrors.attendance} action={askMochiButton} />
                            ) : rows.map(({ year, pct, rec }) => (
                              <MobileRecordCard
                                key={year}
                                title={year}
                                badge={pct !== null ? (
                                  <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">Verified</Badge>
                                ) : (
                                  <Badge variant="outline" className="text-[10px] text-helper">Pending</Badge>
                                )}
                                fields={[
                                  ["Attendance %", pct !== null ? `${pct}%` : "Not recorded"],
                                  ["Verified By", rec?.verifierName || "—"],
                                  ["Recorded Date", rec?.createdAt ? formatLogbookDate(rec.createdAt.slice(0, 10)) : "—"],
                                ]}
                              />
                            ))}
                          </div>
                          <div className="hidden md:block">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="text-xs font-semibold">Training Year</TableHead>
                                <TableHead className="text-xs font-semibold">Attendance %</TableHead>
                                <TableHead className="text-xs font-semibold">Status</TableHead>
                                <TableHead className="text-xs font-semibold">Verified By</TableHead>
                                <TableHead className="text-xs font-semibold">Recorded Date</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {rows.map(({ year, pct, rec }) => (
                                <TableRow key={year}>
                                  <TableCell className="text-xs font-bold text-ink">{year}</TableCell>
                                  <TableCell className="text-xs font-bold text-forest">{pct !== null ? `${pct}%` : "Not recorded"}</TableCell>
                                  <TableCell>
                                    {pct !== null ? (
                                      <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">Verified</Badge>
                                    ) : (
                                      <Badge variant="outline" className="text-[10px] text-helper">Pending</Badge>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-xs text-soft-ink">{rec?.verifierName || "—"}</TableCell>
                                  <TableCell className="text-xs text-soft-ink">{rec?.createdAt ? formatLogbookDate(rec.createdAt.slice(0, 10)) : "—"}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                ) : menteeLoadErrors.attendance ? (
                  <MobileRecordError message={menteeLoadErrors.attendance} action={askMochiButton} />
                ) : (
                  <div className="space-y-4">
                    <div className="fp-logbook-mobile-records space-y-3 md:hidden">
                      {menteeAttendance.length === 0 ? (
                        <MobileRecordEmpty>No daily attendance records found.</MobileRecordEmpty>
                      ) : menteeAttendance.map((a: any) => (
                        <MobileRecordCard
                          key={a.id}
                          title={formatLogbookDate(a.date)}
                          fields={[
                            ["Status", a.status],
                            ["Timings", a.clockIn || a.clockOut ? `${a.clockIn || "—"} to ${a.clockOut || "—"}` : "Full Day"],
                            ["Verified By", a.verifierName || "—"],
                          ]}
                        />
                      ))}
                    </div>
                    <div className="hidden md:block">
                    {menteeAttendance.length === 0 ? (
                      <div className="text-center text-sm text-helper py-6">No daily attendance records found.</div>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs font-semibold">Date</TableHead>
                            <TableHead className="text-xs font-semibold">Status</TableHead>
                            <TableHead className="text-xs font-semibold">Timings</TableHead>
                            <TableHead className="text-xs font-semibold">Verified By</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {menteeAttendance.map((a: any) => (
                            <TableRow key={a.id}>
                              <TableCell className="text-xs font-medium text-ink">{formatLogbookDate(a.date)}</TableCell>
                              <TableCell className="text-xs">{a.status}</TableCell>
                              <TableCell className="text-xs text-soft-ink">{a.clockIn || a.clockOut ? `${a.clockIn || "—"} to ${a.clockOut || "—"}` : "Full Day"}</TableCell>
                              <TableCell className="text-xs text-soft-ink">{a.verifierName || "—"}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                    </div>
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}
      </ResponsiveModalContent>
    </ResponsiveModal>
  );
}
