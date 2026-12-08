import { CompletionTargets } from "@/components/CompletionTargets";
import * as React from "react";
import { ProcedureClinicalDetails } from "@/components/ProcedureClinicalDetails";
import { AcademicRecordDetails } from "@/components/AcademicRecordDetails";
import { academicSectionName } from "@/lib/academic-logbook";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/ui/responsive-modal";
import { DemoCount, DemoProgress, useDemoMotionEnabled } from "@/components/DemoMotion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useLocation } from "wouter";
import { toast } from "sonner";
import {
  CheckCircle2,
  XCircle,
  UserCheck,
  ChevronLeft,
  ChevronRight,
  FileCheck,
  Award,
  AlertTriangle,
  PlusCircle,
  BookOpen,
  FileText,
  X,
  RefreshCw,
  Trash2,
  Pencil,
  CalendarDays,
  Clock,
  LayoutDashboard,
  ArrowRight,
} from "lucide-react";
import { formatLogbookDate, todayForInput } from "@/lib/logbook-config";
import { CaseLogDetails, type CaseLogDetailRecord } from "@/components/CaseLogDetails";
import { PostingAttachments } from "@/components/PostingAttachments";
import { apiGet, apiPatch, apiPost, apiDelete, openCaseLogPhoto, openCertificateFile, openConferenceFile } from "@/lib/apiClient";
import { useIsMobile } from "@/hooks/use-mobile";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { useCurrentUser } from "@/hooks/use-current-user";
import { QuarterlyAppraisalSection } from "@/components/QuarterlyAppraisalSection";
import { MonthlyAssessmentMatrix, MonthlyAssessmentSection } from "@/components/MonthlyAssessmentSection";
import type { MonthlyAssessment } from "@workspace/api-zod";
import { openArogya, publishArogyaContext } from "@/lib/arogya-context";
import { useDepartment } from "@/lib/department-context";
import { getCategoryAccent, statusBadgeClasses } from "@/lib/status-styles";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Cell,
  Tooltip,
} from "recharts";

// ── Types for the /progress response ──────────────────────────────────────────

type ProgressCaseCategory = {
  value: string | null;
  verified: number;
  pending: number;
};

type ProgressProcedure = {
  group: string;
  name: string;
  verified: number;
  pending: number;
  byCompetency: { level: string; verified: number; pending: number }[];
};

type ProgressAcademic = {
  value: string;
  verified: number;
  pending: number;
};

type ProgressClinicalWork = {
  value: string;
  verified: number;
  pending: number;
};

type MenteeProgress = {
  caseCategories: ProgressCaseCategory[];
  procedures: ProgressProcedure[];
  academics: ProgressAcademic[];
  clinicalWorks?: ProgressClinicalWork[];
};

// ── Click-through filter state ─────────────────────────────────────────────────

type LogFilter =
  | { tab: "case-logs"; category: string | null; label: string }
  | { tab: "proc-logs"; group: string; name: string; label: string }
  | { tab: "acad-logs"; activityType: string; label: string }
  | { tab: "clinical-works"; category: string; label: string }
  | null;

const PROFESSOR_REVIEW_FLAG_LABELS: Record<string, string> = {
  missing_required_fields: "A required field is empty",
  outside_posting_dates: "Date is outside verified posting dates",
  duplicate_uhid_date: "Another pending log has the same patient ID and date",
};

// ── Main component ─────────────────────────────────────────────────────────────

export function ProfessorPortal({ activeTab, embedded }: { activeTab?: string; embedded?: boolean }) {
  const currentUser = useCurrentUser();
  const hideUhid = isDemoMode();
  const { config, competencyLevels, caseCategories: deptCaseCategories, procedures: deptProcedures, procedureFields, caseLogFields, academics: deptAcademics,
    clinicalWorkCategories, clinicalWorkSubtypes, academicLogbook, label } = useDepartment();
  const dynamicProcedureFields = Boolean(config?.enabledFeatures?.dynamicProcedureFields);
  const activeProcedureFields = dynamicProcedureFields ? (procedureFields ?? []) : undefined;
  const showProcedureDetails = dynamicProcedureFields || !!config?.enabledFeatures?.procedureClinicalDetails || deptProcedures.some((item) => item.requiredLogFields?.length);
  const [policy, setPolicy] = React.useState<{enrolled:boolean;roles?:string[]}>();
  React.useEffect(() => {
    let active = true;
    setPolicy(undefined);
    const load = isDemoMode() ? Promise.resolve({enrolled:false}) : apiGet("/api/completion/policy");
    load.then(p => { if(active) setPolicy(p); }).catch(() => { if(active) toast.error("Could not load procedure review settings"); });
    return () => { active = false; };
  }, [currentUser?.departmentId]);
  const roleChoices = React.useMemo(() => policy?.enrolled ? (policy.roles ?? []).map((value,i)=>({id:i,value,name:value})) : competencyLevels, [policy,competencyLevels]);
  const canVerifyCompetency = policy?.enrolled || Boolean(config?.enabledFeatures?.procedureExperience)
    && (!dynamicProcedureFields || Boolean(activeProcedureFields?.some((f) => f.id === "competencyLevel") && competencyLevels.length > 0));
  const microbiologyCaseFields = Boolean(config?.enabledFeatures?.microbiologyCaseFields);
  // Behaviour comes only from the department's stored settings. A mentee always belongs to the viewer's department.
  const procedureDetailsField = Boolean(config?.enabledFeatures?.procedureDetailsField);
  const extendedAssessmentTypes = Boolean(config?.enabledFeatures?.extendedAssessmentTypes);
  const yearlyAttendance = Boolean(config?.enabledFeatures?.yearlyAttendance);
  const isHodUser = Boolean(embedded || currentUser?.role === "hod");
  const askMochiButton = (
    <Button type="button" variant="outline" size="sm" onClick={() => openArogya("Why is this record flagged or pending review?")}>
      Ask Mochi about this
    </Button>
  );
  const hideQuarterlyAppraisal = Boolean(
    config?.enabledFeatures?.hideQuarterlyAppraisal ||
    (isHodUser && config?.enabledFeatures?.hideHodQuarterlyAppraisal)
  );
  const monthlyAssessmentEnabled = Boolean(config?.enabledFeatures?.monthlyAssessment);
  const clinicalNames = React.useMemo(() => new Map([...clinicalWorkCategories, ...clinicalWorkSubtypes].map((item) => [item.value, item.name])),
    [clinicalWorkCategories, clinicalWorkSubtypes]);
  const [location, setLocation] = useLocation();
  const [data, setData] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [currentIndex, setCurrentIndex] = React.useState(0);
  const [remarks, setRemarks] = React.useState("");
  const [grade, setGrade] = React.useState("");
  const [competencyOverride, setCompetencyOverride] = React.useState(competencyLevels[0]?.value ?? "");
  const [evaluatedLogs, setEvaluatedLogs] = React.useState<Record<string, any>>({});
  const [departmentFilter, setDepartmentFilter] = React.useState("all");

  // Selected mentee for Logbook Inspector Modal
  const [selectedMentee, setSelectedMentee] = React.useState<any | null>(null);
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

  // Assessment form state
  const [assessExamName, setAssessExamName] = React.useState("");
  const [assessStudentId, setAssessStudentId] = React.useState("");
  const [assessMarks, setAssessMarks] = React.useState("");
  const [assessType, setAssessType] = React.useState<string>("quarterly");
  const [assessDate, setAssessDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [assessSubmitting, setAssessSubmitting] = React.useState(false);

  const getTabFromPath = () => {
    if (activeTab) return activeTab;
    if (location === "/review-queue") return "review-queue";
    if (location === "/mentees") return "mentees";
    if (location === "/assessments") return "assessments";
    if (location === "/daily-attendance" || location === "/attendance") return "daily-attendance";
    return "dashboard";
  };

  const currentTab = getTabFromPath();

  const handleTabChange = (val: string) => {
    if (val === "review-queue") setLocation("/review-queue");
    else if (val === "mentees") setLocation("/mentees");
    else if (val === "assessments") setLocation("/assessments");
    else if (val === "daily-attendance") setLocation("/daily-attendance");
    else setLocation("/");
  };

  const fetchProfessorData = React.useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const user = getCurrentUser();

      if (!user?.id) {
        setError("Not logged in");
        setLoading(false);
        return;
      }

      const json = await apiGet(`/api/professors/${user.id}/review-queue`);
      setData(json);

      setEvaluatedLogs((prev) => {
        const freshReviewIds = new Set((json.pendingReviews || []).map((r: any) => String(r.id)));
        const next = { ...prev };
        let changed = false;
        for (const key of Object.keys(next)) {
          if (!freshReviewIds.has(key)) {
            delete next[key];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    } catch (e: any) {
      setError(e.message || "Failed to load review queue");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    fetchProfessorData();
  }, [fetchProfessorData]);

  const reviews = data?.pendingReviews || [];
  const currentQueueItem = reviews[currentIndex];
  const allStudents = data?.assignedMentees || [];
  const mentees = departmentFilter === "all"
    ? allStudents
    : allStudents.filter((student: any) => student.department === departmentFilter);

  React.useEffect(() => {
    if (selectedMentee?.id) {
      publishArogyaContext({ studentId: Number(selectedMentee.id) });
      return;
    }
    if (currentTab === "review-queue" && currentQueueItem?.dbId) {
      const logTypes: Record<string, "case" | "procedure" | "academic" | "clinical-work" | "conference"> = {
        case: "case", procedure: "procedure", academic: "academic", clinical_work: "clinical-work", conference: "conference",
      };
      const type = logTypes[currentQueueItem.logType];
      if (type) {
        publishArogyaContext({ studentId: Number(currentQueueItem.studentId), log: { type, id: Number(currentQueueItem.dbId) } });
        return;
      }
    }
    publishArogyaContext(null);
  }, [selectedMentee?.id, currentTab, currentQueueItem?.dbId, currentQueueItem?.logType, currentQueueItem?.studentId]);

  // Auto-clamp currentIndex if the review queue shrinks after an action
  React.useEffect(() => {
    if (reviews.length > 0 && currentIndex >= reviews.length) {
      setCurrentIndex(reviews.length - 1);
    }
  }, [reviews.length, currentIndex]);

  // Reset competencyOverride to default level when navigating to a new queue item or active competency list changes
  React.useEffect(() => {
    setCompetencyOverride(policy?.enrolled ? "" : competencyLevels[0]?.value ?? "");
  }, [currentIndex, reviews[currentIndex]?.dbId, policy, competencyLevels]);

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


  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="flex flex-col items-center space-y-4">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-line-soft border-t-forest"></div>
          <p className="text-sm font-medium text-helper">Loading Faculty Review Queue...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center space-y-4">
        <p className="text-status-foreground">{error}</p>
        <div className="flex items-center gap-2">
          <Button onClick={fetchProfessorData} variant="outline">Try Again</Button>
          {askMochiButton}
        </div>
      </div>
    );
  }

  const currentItem = reviews[currentIndex];
  const recognizedReviewFlags = Array.isArray(currentItem?.reviewFlags)
    ? [...new Set((currentItem.reviewFlags as unknown[]).filter((flag): flag is string =>
      typeof flag === "string" && Object.prototype.hasOwnProperty.call(PROFESSOR_REVIEW_FLAG_LABELS, flag)))]
    : [];

  const handleReviewAction = async (status: "verified" | "rejected") => {
    if (!currentItem || isSubmitting) return;
    if (currentItem.logType === "procedure" && status === "verified" && (!policy || (policy.enrolled && !competencyOverride))) {
      toast.error("Confirm the role performed before verifying"); return;
    }

    setIsSubmitting(true);
    try {
      await apiPatch(`/api/logs/${currentItem.logType}/${currentItem.dbId}/review`, {
        status,
        comments: remarks,
        ...(currentItem.logType === "procedure" && canVerifyCompetency && competencyOverride
          ? { facultyVerifiedLevel: competencyOverride }
          : {}),
        ...(currentItem.logType === "academic" && grade
          ? { facultyGrade: grade }
          : {})
      });

      // Optimistic update for evaluatedLogs mapping
      setEvaluatedLogs(prev => ({
        ...prev,
        [currentItem.id]: { status, remarks, grade },
      }));

      toast.success(status === "verified" ? `Number ${currentItem.id} verified` : `Revision Requested for ${currentItem.id}`);

      setRemarks("");
      setGrade("");
      // Refresh real data so the roster updates and the queue shrinks
      await fetchProfessorData();
    } catch (err: any) {
      toast.error(err.message || "Failed to submit review");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApprove = () => handleReviewAction("verified");
  const handleReject = () => handleReviewAction("rejected");

  // ── Helper: derive faculty role from review-queue response ────────────────────
  // data?.faculty?.role === "hod" means this portal is rendering in HOD context.
  const callerIsHod = data?.faculty?.role === "hod";

  return (
    <div className="mobile-portal space-y-6 pb-12">
      {/* Top Banner: Professor Profile — hidden when embedded in HOD portal */}
      {!embedded && (
        <div className="mobile-portal-banner rounded-2xl bg-deep p-6 text-white shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <Badge className="bg-white/20 text-white border-forest/30 text-xs font-semibold mb-2">
              Faculty &amp; Evaluator Portal
            </Badge>
            <h2 className="text-2xl font-black">Welcome, {currentUser?.name || data?.faculty?.name}</h2>
            <p className="text-xs text-white">
              Department faculty • <strong><DemoCount value={allStudents.length} /> approved students</strong>
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="bg-forest/10 border border-forest/30 px-4 py-2 rounded-xl text-right">
              <p className="text-xl font-extrabold text-mint"><DemoCount value={Math.max(0, reviews.length - Object.keys(evaluatedLogs).length)} /></p>
              <p className="text-[11px] text-white font-medium">Pending Review Items</p>
            </div>
          </div>
        </div>
      )}



      <Tabs value={currentTab} onValueChange={handleTabChange} className="w-full">
        {/* Inner tab bar — hidden when embedded in HOD portal (HOD sidebar handles navigation) */}
        {!embedded && (
          <TabsList className="hidden md:inline-flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-xl border border-line-soft bg-white p-1 shadow-sm sm:w-auto">
            <TabsTrigger value="dashboard" className="gap-2 text-xs font-semibold">
              <LayoutDashboard className="h-4 w-4" /> Dashboard
            </TabsTrigger>
            <TabsTrigger value="review-queue" className="gap-2 text-xs font-semibold">
              <FileCheck className="h-4 w-4" /> Sequential Review Queue (<DemoCount value={Math.max(0, reviews.length - Object.keys(evaluatedLogs).length)} />)
            </TabsTrigger>
            <TabsTrigger value="mentees" className="gap-2 text-xs font-semibold">
              <UserCheck className="h-4 w-4" /> All Students (<DemoCount value={allStudents.length} />)
            </TabsTrigger>
            <TabsTrigger value="assessments" className="gap-2 text-xs font-semibold">
              <Award className="h-4 w-4" /> Add Assessment
            </TabsTrigger>
            {(config?.enabledFeatures?.dailyAttendance || yearlyAttendance) && (
              <TabsTrigger value="daily-attendance" className="gap-2 text-xs font-semibold">
                <CalendarDays className="h-4 w-4" /> {yearlyAttendance ? "Yearly Attendance" : "Daily Attendance"}
              </TabsTrigger>
            )}
          </TabsList>
        )}

        {/* Tab 0: Faculty Dashboard */}
        <TabsContent value="dashboard" className="pt-4 space-y-6">
          {(() => {
            const pendingCount = Math.max(0, reviews.length - Object.keys(evaluatedLogs).length);
            const trackedStudents = allStudents.filter((s: any) => s.overallCompletion !== null && s.overallCompletion !== undefined);
            const avgCompletion = trackedStudents.length > 0
              ? Math.round(trackedStudents.reduce((sum: number, s: any) => sum + Number(s.overallCompletion || 0), 0) / trackedStudents.length)
              : null;
            const attentionCount = allStudents.filter((s: any) => s.shortfallStatus === "at_risk" || s.shortfallStatus === "behind").length;
            const activeReviews = reviews.filter((r: any) => !evaluatedLogs[String(r.id)]);
            const typeCounts = [
              { label: "Case Logs", count: activeReviews.filter((r: any) => r.logType === "case").length },
              { label: "Procedure Logs", count: activeReviews.filter((r: any) => r.logType === "procedure").length },
              { label: "Academic Activities", count: activeReviews.filter((r: any) => r.logType === "academic").length },
              { label: "Clinical Work", count: activeReviews.filter((r: any) => r.logType === "clinical_work").length },
              { label: "Conferences", count: activeReviews.filter((r: any) => r.logType === "conference").length },
            ].filter((item) => item.count > 0);
            const priorityOrder: Record<string, number> = { behind: 0, at_risk: 1, on_track: 2, not_tracked: 3 };
            const residentSnapshot = [...allStudents]
              .sort((a: any, b: any) => {
                const pa = priorityOrder[a.shortfallStatus] ?? 3;
                const pb = priorityOrder[b.shortfallStatus] ?? 3;
                if (pa !== pb) return pa - pb;
                return (a.overallCompletion ?? 999) - (b.overallCompletion ?? 999);
              })
              .slice(0, 6);

            return (
              <>
                <div className="mobile-stats-grid grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <Card className="border-line-soft bg-white shadow-xs">
                    <CardContent className="p-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-helper">Pending Reviews</p>
                      <p className="mt-2 text-2xl font-black text-ink"><DemoCount value={pendingCount} /></p>
                      <p className="mt-1 text-xs text-soft-ink">Entries awaiting verification</p>
                    </CardContent>
                  </Card>
                  <Card className="border-line-soft bg-white shadow-xs">
                    <CardContent className="p-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-helper">Approved Residents</p>
                      <p className="mt-2 text-2xl font-black text-ink"><DemoCount value={allStudents.length} /></p>
                      <p className="mt-1 text-xs text-soft-ink">Active in your department</p>
                    </CardContent>
                  </Card>
                  <Card className="border-line-soft bg-white shadow-xs">
                    <CardContent className="p-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-helper">Average Progress</p>
                      <p className="mt-2 text-2xl font-black text-ink">
                        {avgCompletion !== null ? <DemoCount value={avgCompletion} suffix="%" /> : <span className="text-base font-semibold text-helper">Not configured</span>}
                      </p>
                      <p className="mt-1 text-xs text-soft-ink">Across tracked requirements</p>
                    </CardContent>
                  </Card>
                  <Card className="border-line-soft bg-white shadow-xs">
                    <CardContent className="p-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-helper">Need Attention</p>
                      <p className="mt-2 text-2xl font-black text-ink"><DemoCount value={attentionCount} /></p>
                      <p className="mt-1 text-xs text-soft-ink">Residents behind or at risk</p>
                    </CardContent>
                  </Card>
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <Card className="border border-line-soft bg-white shadow-xs">
                    <CardHeader className="pb-3 border-b border-line-soft flex flex-row items-center justify-between gap-2">
                      <div>
                        <CardTitle className="text-base font-bold text-ink">Evaluation Queue Overview</CardTitle>
                        <CardDescription className="text-xs text-helper">
                          Pending submissions awaiting your review
                        </CardDescription>
                      </div>
                      <Button size="sm" onClick={() => setLocation("/review-queue")} className="bg-forest hover:bg-forest text-white text-xs font-semibold gap-1.5">
                        Open Queue <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </CardHeader>
                    <CardContent className="pt-4 space-y-4">
                      {activeReviews.length === 0 ? (
                        <div className="py-8 text-center">
                          <CheckCircle2 className="mx-auto h-8 w-8 text-forest mb-2" />
                          <p className="text-sm font-semibold text-ink">All caught up</p>
                          <p className="text-xs text-helper mt-1">There are no pending entries in your evaluation queue.</p>
                        </div>
                      ) : (
                        <>
                          {typeCounts.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {typeCounts.map((tc) => (
                                <Badge key={tc.label} variant="secondary" className="bg-mist text-ink border border-line-soft text-xs font-semibold">
                                  {tc.label}: {tc.count}
                                </Badge>
                              ))}
                            </div>
                          )}
                          <div className="divide-y divide-line-soft rounded-lg border border-line-soft">
                            {activeReviews.slice(0, 5).map((item: any) => (
                              <div key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                                <div className="min-w-0">
                                  <p className="font-semibold text-ink truncate">
                                    {item.title || item.procedureName || item.diagnosisProvisional || item.topic || "Log Entry"}
                                  </p>
                                  <p className="text-[11px] text-helper truncate">
                                    {item.studentName || "Resident"} · {formatLogbookDate(item.date)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {Array.isArray(item.flags) && item.flags.length > 0 && (
                                    <Badge variant="outline" className="border-status-border text-status-foreground text-[10px]">
                                      Flagged
                                    </Badge>
                                  )}
                                  <Badge variant="outline" className="text-[10px] capitalize">
                                    {String(item.logType || "log").replace("_", " ")}
                                  </Badge>
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </CardContent>
                  </Card>

                  <Card className="border border-line-soft bg-white shadow-xs">
                    <CardHeader className="pb-3 border-b border-line-soft flex flex-row items-center justify-between gap-2">
                      <div>
                        <CardTitle className="text-base font-bold text-ink">Resident Progress Snapshot</CardTitle>
                        <CardDescription className="text-xs text-helper">
                          Training progress across your department
                        </CardDescription>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setLocation("/mentees")} className="text-xs font-semibold gap-1.5">
                        All Students <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </CardHeader>
                    <CardContent className="pt-4">
                      {residentSnapshot.length === 0 ? (
                        <p className="py-8 text-center text-xs text-helper">No approved residents found in this department.</p>
                      ) : (
                        <div className="divide-y divide-line-soft rounded-lg border border-line-soft">
                          {residentSnapshot.map((m: any) => (
                            <div key={m.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p className="text-xs font-bold text-ink truncate">{m.name}</p>
                                  {renderShortfallBadge(m.shortfallStatus)}
                                </div>
                                {m.overallCompletion !== null && m.overallCompletion !== undefined ? (
                                  <div className="mt-1.5 flex items-center gap-2 max-w-[220px]">
                                    <DemoProgress value={m.overallCompletion} className="h-1.5 flex-1" />
                                    <span className="text-[11px] font-semibold text-ink"><DemoCount value={m.overallCompletion} suffix="%" /></span>
                                  </div>
                                ) : (
                                  <p className="mt-1 text-[11px] text-helper">{m.registrationNumber || "Targets not configured"}</p>
                                )}
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSelectedMentee(m);
                                  toast.info(`Opening Logbook for ${m.name}`);
                                }}
                                className="text-xs text-forest border-line font-semibold gap-1 shrink-0"
                              >
                                <BookOpen className="h-3.5 w-3.5" /> View
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </>
            );
          })()}
        </TabsContent>

        {/* Tab 1: Sequential Fast Review Queue */}
        <TabsContent value="review-queue" className="pt-4 space-y-6" data-tour="review-queue">
          {reviews.length === 0 || currentIndex >= reviews.length ? (
            <Card className="p-8 text-center bg-white border border-line-soft">
              <CheckCircle2 className="h-12 w-12 text-status-foreground mx-auto mb-3" />
              <h3 className="text-base font-bold text-ink">Review Queue Clear!</h3>
              <p className="text-xs text-helper">All submitted student logs have been reviewed and verified.</p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Submission Detail View */}
              <div className="lg:col-span-2 space-y-4">
                <Card className="border border-line-soft shadow-xs bg-white" data-tour="review-first-item">
                  <CardHeader className="border-b border-line-soft pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="bg-mist text-forest border-line text-xs">
                          Item {currentIndex + 1} of {reviews.length}
                        </Badge>
                        <Badge className="bg-sage text-ink text-xs">
                          {currentItem.type}
                        </Badge>
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={currentIndex === 0}
                          onClick={() => setCurrentIndex(currentIndex - 1)}
                          className="h-8 text-xs"
                        >
                          <ChevronLeft className="h-4 w-4 mr-1" /> Previous
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={currentIndex === reviews.length - 1}
                          onClick={() => setCurrentIndex(currentIndex + 1)}
                          className="h-8 text-xs"
                        >
                          Next <ChevronRight className="h-4 w-4 ml-1" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="p-6 space-y-4">
                    <div className="flex items-start justify-between border-b border-line-soft pb-4">
                      <div>
                        <h3 className="text-lg font-bold text-ink">{currentItem.title}</h3>
                        <p className="text-xs text-helper mt-0.5">
                          Submitted by <strong className="text-ink">{currentItem.studentName}</strong>
                        </p>
                      </div>
                      <span className="text-xs text-helper font-mono">{formatLogbookDate(currentItem.date)}</span>
                    </div>

                    {recognizedReviewFlags.length > 0 && (
                      <div className="rounded-lg border border-status-border bg-status p-3 space-y-2">
                        <ul className="list-disc pl-4 space-y-1 text-xs text-status-foreground">
                          {recognizedReviewFlags.map((flag) => (
                            <li key={flag}>{PROFESSOR_REVIEW_FLAG_LABELS[flag]}</li>
                          ))}
                        </ul>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            openArogya("Why is this log flagged or pending review?");
                            void apiPost("/api/arogya/usage", { eventType: "nudge_click" }).catch(() => {});
                          }}
                        >
                          Ask Mochi about this
                        </Button>
                      </div>
                    )}

                    {currentItem.type === "Case Log" ? (
                      <>
                        <CaseLogDetails caseLog={currentItem as CaseLogDetailRecord} hideUhid={hideUhid} medicalSummaryCaseFields={Boolean(config?.enabledFeatures?.medicalSummaryCaseFields)} microbiologyCaseFields={microbiologyCaseFields} customFieldDefinitions={caseLogFields} />
                        {currentItem.photoFileType && (
                          <p className="text-xs font-medium">
                            <button type="button" className="text-forest hover:underline" onClick={() => openCaseLogPhoto(currentItem.studentId, currentItem.dbId).catch((err) => toast.error(err instanceof Error ? err.message : "Unable to open photo"))}>
                              View photo ↗
                            </button>
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="bg-mist p-4 rounded-xl space-y-2 border border-line-soft">
                        <h4 className="text-xs font-semibold uppercase text-helper">Submission Details</h4>
                        <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{currentItem.detail}</p>
                        {currentItem.patientInfo && <p className="text-xs text-soft-ink font-medium">Patient Info: {currentItem.patientInfo}</p>}
                        {!hideUhid && currentItem.patientUhid && <p className="text-xs font-semibold text-forest">{label("caseLog.caseId")}: {currentItem.patientUhid}</p>}
                        {!hideUhid && currentItem.caseNumber && <p className="text-xs font-semibold text-forest">Case number: {currentItem.caseNumber}</p>}
                        {currentItem.type === "Conference" && currentItem.location && <p className="text-xs text-soft-ink font-medium">Location: {currentItem.location}</p>}
                        {currentItem.type === "Conference" && currentItem.conferenceType && <p className="text-xs text-soft-ink font-medium">Type: {currentItem.conferenceType === "workshop" ? "Workshop" : currentItem.conferenceType === "cme" ? "CME" : "Conference"}</p>}
                        {currentItem.type === "Conference" && currentItem.level && <p className="text-xs text-soft-ink font-medium">Level: {currentItem.level}</p>}
                        {currentItem.type === "Conference" && currentItem.category && <p className="text-xs text-soft-ink font-medium">Category: {currentItem.category}</p>}
                        {currentItem.type === "Academic" && (
                          <AcademicRecordDetails activityType={currentItem.activityType || ""}
                            description={currentItem.description} presentationType={currentItem.presentationType} />
                        )}
                        {currentItem.type === "Procedure" && showProcedureDetails && (!dynamicProcedureFields || (activeProcedureFields?.length ?? 0) > 0) && (
                          <ProcedureClinicalDetails
                            entry={{
                              patientAge: currentItem.patientAge || currentItem.patientInfo,
                              patientUhid: currentItem.patientUhid,
                              sex: currentItem.sex,
                              diagnosis: currentItem.diagnosis,
                              setting: currentItem.setting,
                              competencyLevel: currentItem.declaredCompetency,
                              customFields: currentItem.customFields,
                            }}
                            fields={activeProcedureFields}
                          />
                        )}
                        {currentItem.type === "Procedure" && !showProcedureDetails && (config?.enabledFeatures?.freeTextProcedures || procedureDetailsField) && (
                          <>
                            {currentItem.diagnosis && <p className="text-xs text-soft-ink font-medium">{procedureDetailsField ? "Details" : "Diagnosis"}: {currentItem.diagnosis}</p>}
                            {!procedureDetailsField && currentItem.sex && <p className="text-xs text-soft-ink font-medium">Sex: {currentItem.sex}</p>}
                          </>
                        )}
                        {currentItem.type === "Conference" && currentItem.certificateUrl && (
                          <p className="text-xs text-soft-ink font-medium overflow-hidden text-ellipsis whitespace-nowrap">Certificate: <a href={currentItem.certificateUrl} target="_blank" rel="noopener noreferrer" className="text-forest hover:underline">{currentItem.certificateUrl}</a></p>
                        )}
                        {currentItem.type === "Conference" && currentItem.certificateFileType && (
                          <p className="text-xs font-medium">
                            <button type="button" className="text-forest hover:underline" onClick={() => openConferenceFile(currentItem.studentId, currentItem.dbId).catch((err) => toast.error(err instanceof Error ? err.message : "Unable to open photo"))}>
                              View photo ↗
                            </button>
                          </p>
                        )}
                      </div>
                    )}

                    {evaluatedLogs[currentItem.id] && (
                      <div className="p-3 rounded-lg bg-status border border-status-border text-xs text-status-foreground flex items-center justify-between">
                        <span>Evaluated Status: <strong>{evaluatedLogs[currentItem.id].status.toUpperCase()}</strong> {evaluatedLogs[currentItem.id].remarks ? `(${evaluatedLogs[currentItem.id].remarks})` : "(No remark)"}</span>
                        <Badge className="bg-forest">Saved</Badge>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Fast Evaluation Panel */}
              <div className="space-y-4">
                <Card data-tour="review-fast-evaluation" className="border border-line-soft shadow-sm bg-white">
                  <CardHeader className="bg-mist border-b border-line-soft pb-3">
                    <CardTitle className="text-sm font-bold text-forest flex items-center gap-2">
                      <FileCheck className="h-4 w-4 text-forest" /> Fast Faculty Evaluation
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-4 space-y-4">
                    {currentItem.type === "Procedure" && canVerifyCompetency && (
                      <div className="space-y-2">
                        <label className="text-xs font-semibold text-ink">{policy?.enrolled ? "Confirm role performed" : "Verified Competency Level"}</label>
                        <Select value={competencyOverride} onValueChange={setCompetencyOverride}>
                          <SelectTrigger className="text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {roleChoices.map((c) => <SelectItem key={c.id} value={c.value}>{c.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <p className="text-[10px] text-helper">Available only while reviewing procedure logs.</p>
                      </div>
                    )}

                    {currentItem.type === "Academic" && (
                      <div className="space-y-2">
                        <label className="text-xs font-semibold text-ink">Scholastic Grade</label>
                        <div className="flex gap-2">
                          {["A+", "A", "B+", "B", "C"].map((g) => (
                            <button
                              key={g}
                              type="button"
                              onClick={() => setGrade(g)}
                              className={`flex-1 py-1.5 rounded text-xs font-bold transition-all border ${grade === g ? "bg-forest text-white border-forest" : "bg-sage text-ink border-line-soft hover:bg-sage"
                                }`}
                            >
                              {g}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-ink">Faculty Remarks</label>
                      <Textarea
                        rows={3}
                        placeholder="Add constructive feedback or verification notes..."
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        className="text-xs"
                      />
                    </div>

                    <div className="mobile-review-actions sticky bottom-[calc(64px+env(safe-area-inset-bottom))] z-20 -mx-4 grid grid-cols-2 gap-3 border-t border-line-soft bg-white/95 p-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0 md:pt-2">
                      <Button
                        onClick={handleReject}
                        disabled={isSubmitting}
                        variant="outline"
                        className="min-h-[44px] border-status-border text-status-foreground hover:bg-status text-xs font-semibold gap-1"
                      >
                        <XCircle className="h-4 w-4" /> Request Revision
                      </Button>
                      <Button
                        onClick={handleApprove}
                        disabled={isSubmitting}
                        data-tour="review-approve"
                        className="min-h-[44px] bg-forest hover:bg-forest text-white text-xs font-semibold gap-1"
                      >
                        <CheckCircle2 className="h-4 w-4" /> Verify &amp; Next
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </TabsContent>

        {/* Tab 2: All Students List with Full Logbook Inspector */}
        <TabsContent value="mentees" className="pt-4 space-y-4">
          <Card className="border-line-soft bg-mist">
            <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
              <div>
                <p className="font-bold text-ink">Privacy-protected student access</p>
                <p className="mt-1 text-xs text-soft-ink">
                  {data?.faculty?.role === "hod"
                    ? "As HOD, you can inspect progress and complete logbooks for every approved student in your department."
                    : "Progress is visible department-wide; detailed entries are limited to logs explicitly sent to you."}
                </p>
              </div>
            </CardContent>
          </Card>
          <Card data-tour="faculty-progress-list" className="border border-line-soft shadow-xs bg-white">
            <CardHeader className="pb-3 border-b border-line-soft">
              <CardTitle className="text-base font-bold text-ink">All PG Students Progress</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="space-y-3 p-3 md:hidden">
                {mentees.map((m: any, index: number) => (
                  <div
                    key={m.id}
                    className={`rounded-xl border border-line-soft bg-white p-3.5 shadow-sm space-y-3 ${isDemoMode() ? "demo-stagger-item" : ""}`}
                    style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-ink truncate">{m.name}</p>
                        <p className="text-xs text-helper">{m.registrationNumber}</p>
                      </div>
                      <div className="shrink-0">{renderShortfallBadge(m.shortfallStatus)}</div>
                    </div>
                    <div className="space-y-1">
                      {m.overallCompletion !== null && m.overallCompletion !== undefined ? (
                        <>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-helper">Requirement Progress</span>
                            <span className="font-semibold text-ink"><DemoCount value={m.overallCompletion} suffix="%" /></span>
                          </div>
                          <DemoProgress value={m.overallCompletion} className="h-2" />
                        </>
                      ) : (
                        <p className="text-xs text-helper">Requirement Progress: Not configured</p>
                      )}
                    </div>
                    <Button
                      data-tour={index === 0 ? "faculty-view-logbook" : undefined}
                      onClick={() => {
                        setSelectedMentee(m);
                        toast.info(`Opening Logbook for ${m.name}`);
                      }}
                      size="sm"
                      variant="outline"
                      className="w-full min-h-[44px] text-xs text-forest border-line font-semibold gap-1.5"
                    >
                      <BookOpen className="h-4 w-4" /> View Logbook
                    </Button>
                  </div>
                ))}
              </div>
              <div className="hidden md:block">
                <Table>
                <TableHeader className="bg-mist">
                  <TableRow>
                    <TableHead className="text-xs font-semibold">Resident Name</TableHead>
                    <TableHead className="text-xs font-semibold">Requirement Progress</TableHead>
                    <TableHead className="text-xs font-semibold">Shortfall Status</TableHead>
                    <TableHead className="text-xs font-semibold text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mentees.map((m: any, index: number) => (
                    <TableRow key={m.id} className={isDemoMode() ? "demo-stagger-item" : undefined} style={isDemoMode() ? { "--demo-stagger-index": index } as React.CSSProperties : undefined}>
                      <TableCell className="font-bold text-xs text-ink">
                        {m.name}
                        <p className="text-[11px] text-helper font-normal">{m.registrationNumber}</p>
                      </TableCell>
                      <TableCell className="text-xs w-48">
                        {m.overallCompletion !== null && m.overallCompletion !== undefined ? (
                          <>
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span className="font-semibold text-ink"><DemoCount value={m.overallCompletion} suffix="%" /></span>
                            </div>
                            <DemoProgress value={m.overallCompletion} className="h-2" />
                          </>
                        ) : (
                          <span className="text-helper">Not configured</span>
                        )}
                      </TableCell>
                      <TableCell>{renderShortfallBadge(m.shortfallStatus)}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          data-tour={index === 0 ? "faculty-view-logbook" : undefined}
                          onClick={() => {
                            setSelectedMentee(m);
                            toast.info(`Opening Logbook for ${m.name}`);
                          }}
                          size="sm"
                          variant="outline"
                          className="text-xs text-forest border-line font-semibold gap-1.5"
                        >
                          <BookOpen className="h-3.5 w-3.5" /> View Logbook
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: Add Assessment */}
        <TabsContent value="assessments" className="pt-4 space-y-4">
          <Card data-tour="faculty-add-assessment" className="border border-line-soft bg-white">
            <CardHeader className="pb-3 border-b border-line-soft">
              <CardTitle className="text-base font-bold text-ink">Add Assessment Score</CardTitle>
              <CardDescription className="text-xs text-helper">
                Enter exam results for a student in your department. The assessment will be attributed to your account automatically.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!assessExamName || !assessMarks || !assessStudentId) {
                    toast.error("Please fill in all required fields");
                    return;
                  }
                  setAssessSubmitting(true);
                  try {
                    await apiPost(`/api/students/${assessStudentId}/assessments`, {
                      examName: assessExamName,
                      type: assessType,
                      date: assessDate,
                      marks: assessMarks,
                    });
                    toast.success("Assessment recorded successfully");
                    setAssessExamName("");
                    setAssessStudentId("");
                    setAssessMarks("");
                    setAssessType(extendedAssessmentTypes ? "continuous" : "quarterly");
                    setAssessDate(new Date().toISOString().slice(0, 10));
                  } catch (err: any) {
                    toast.error(err.message || "Failed to record assessment");
                  } finally {
                    setAssessSubmitting(false);
                  }
                }}
                className="space-y-5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-ink">Student <span className="text-status-foreground">*</span></label>
                    <Select value={assessStudentId} onValueChange={setAssessStudentId}>
                      <SelectTrigger className="text-xs">
                        <SelectValue placeholder="Select student" />
                      </SelectTrigger>
                      <SelectContent>
                        {allStudents.map((s: any) => (
                          <SelectItem key={s.id} value={String(s.id)}>
                            {s.name}
                            {s.registrationNumber ? ` — ${s.registrationNumber}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-ink">Exam Name <span className="text-status-foreground">*</span></label>
                    <Input
                      value={assessExamName}
                      onChange={(e) => setAssessExamName(e.target.value)}
                      placeholder="e.g. Q1 Theory Exam 2026"
                      className="text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-ink">Marks (out of 100) <span className="text-status-foreground">*</span></label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      value={assessMarks}
                      onChange={(e) => setAssessMarks(e.target.value)}
                      placeholder="e.g. 78"
                      className="text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-ink">Type</label>
                    <Select value={assessType} onValueChange={(val: any) => setAssessType(val)}>
                      <SelectTrigger className="text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {extendedAssessmentTypes ? (
                          <>
                            <SelectItem value="continuous">Continuous</SelectItem>
                            <SelectItem value="quarterly">Quarterly</SelectItem>
                            <SelectItem value="half_yearly">Half Yearly</SelectItem>
                            <SelectItem value="annual">Annual</SelectItem>
                          </>
                        ) : (
                          <>
                            <SelectItem value="quarterly">Quarterly</SelectItem>
                            <SelectItem value="annual">Annual</SelectItem>
                          </>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-ink">Date</label>
                    <Input
                      type="date"
                      value={assessDate}
                      onChange={(e) => setAssessDate(e.target.value)}
                      className="text-xs"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  disabled={assessSubmitting}
                  className="bg-forest hover:bg-deep text-white font-semibold text-xs gap-2"
                >
                  <PlusCircle className="h-4 w-4" />
                  {assessSubmitting ? "Saving..." : "Record Assessment"}
                </Button>
              </form>
            </CardContent>
          </Card>
          {monthlyAssessmentEnabled ? (
            <MonthlyAssessmentSection />
          ) : (
            !hideQuarterlyAppraisal && <QuarterlyAppraisalSection />
          )}
        </TabsContent>

        {/* Tab 4: Attendance (Daily or Yearly) */}
        {(config?.enabledFeatures?.dailyAttendance || yearlyAttendance) && (
          <TabsContent value="daily-attendance" className="pt-4 space-y-4">
            {yearlyAttendance ? (
              <FacultyYearlyAttendanceSection allStudents={allStudents} />
            ) : (
              <FacultyDailyAttendanceSection allStudents={allStudents} />
            )}
          </TabsContent>
        )}
      </Tabs>

      {/* Mentee Detailed Logbook Inspector Modal */}
      <ResponsiveModal open={!!selectedMentee} onOpenChange={() => {
        setSelectedMentee(null);
        setLogFilter(null);
        setDialogTab("progress");
      }}>
        <ResponsiveModalContent className="sm:max-w-[900px] max-h-[85vh] overflow-y-auto bg-white">
          {selectedMentee && (
            <div className="space-y-4">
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

              {selectedMentee.overallCompletion !== null && selectedMentee.overallCompletion !== undefined && (
                <div className="bg-mist p-4 rounded-xl space-y-2 border border-line-soft">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-ink">Overall MCI Requirement Completion</span>
                    <span className="font-bold text-forest"><DemoCount value={selectedMentee.overallCompletion} suffix="%" /></span>
                  </div>
                  <DemoProgress value={selectedMentee.overallCompletion} className="h-2" />
                </div>
              )}

              <Tabs value={dialogTab} onValueChange={(v) => { setDialogTab(v); setLogFilter(null); }} className="w-full">
                <TabsList className="bg-sage p-1 rounded-lg w-full h-auto flex flex-nowrap sm:flex-wrap justify-start overflow-x-auto gap-1">
                  <TabsTrigger value="progress" className="text-xs whitespace-nowrap">Training Progress</TabsTrigger>
                  {!config?.enabledFeatures?.hideCaseLogs && <TabsTrigger value="case-logs" className="text-xs whitespace-nowrap">Clinical Case Logs</TabsTrigger>}
                  {!config?.enabledFeatures?.hideProcedureLogs && <TabsTrigger value="proc-logs" className="text-xs whitespace-nowrap">Procedure Logs</TabsTrigger>}
                  {config?.enabledFeatures?.clinicalWorks && <TabsTrigger value="clinical-works" className="text-xs whitespace-nowrap">Clinical Work</TabsTrigger>}
                  <TabsTrigger value="acad-logs" className="text-xs whitespace-nowrap">Academic Activity</TabsTrigger>
                  {!config?.enabledFeatures?.hidePostings && <TabsTrigger value="postings" className="text-xs whitespace-nowrap">Postings</TabsTrigger>}
                  <TabsTrigger value="thesis" className="text-xs whitespace-nowrap">Thesis</TabsTrigger>
                  <TabsTrigger value="certifications" className="text-xs whitespace-nowrap">Certifications</TabsTrigger>
                  {config?.enabledFeatures?.awards && (
                    <TabsTrigger value="awards" className="text-xs whitespace-nowrap">Awards & Achievements</TabsTrigger>
                  )}
                  <TabsTrigger value="assessments" className="text-xs whitespace-nowrap">Assessments</TabsTrigger>
                  {(config?.enabledFeatures?.dailyAttendance || yearlyAttendance) && (
                    <TabsTrigger value="attendance" className="text-xs whitespace-nowrap">
                      {yearlyAttendance ? "Yearly Attendance" : "Daily Attendance"}
                    </TabsTrigger>
                  )}
                </TabsList>

                {/* ── Progress Tab ─────────────────────────────────────────── */}
                <TabsContent value="progress" data-tour="faculty-student-progress" className="pt-3">
                  {menteeLogsLoading ? (
                    <div className="flex h-32 items-center justify-center">
                      <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
                    </div>
                  ) : menteeProgressError ? (
                    /* ── Error state — never show zeros on fetch failure ── */
                    <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-status-border bg-status p-8 text-center">
                      <AlertTriangle className="h-8 w-8 text-status-foreground" />
                      <div>
                        <p className="font-semibold text-status-foreground">Failed to load progress data</p>
                        <p className="mt-1 text-xs text-status-foreground">{menteeProgressError}</p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-status-border text-status-foreground gap-2"
                        onClick={() => {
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
                      >
                        <RefreshCw className="h-4 w-4" /> Retry
                      </Button>
                    </div>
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
                      onBarClick={(filter) => {
                        setLogFilter(filter);
                        setDialogTab(filter?.tab ?? "case-logs");
                      }}
                    />
                  ) : (
                    /* ── Empty state before load completes ── */
                    <div className="flex h-32 items-center justify-center">
                      <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
                    </div>
                  )}
                </TabsContent>

                {/* ── Clinical Case Logs Tab ───────────────────────────────── */}
                <TabsContent value="case-logs" className="pt-3">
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
                          const rows = logFilter?.tab === "case-logs"
                            ? (menteeLogs?.caseLogs ?? []).filter((log: any) => log.category === (logFilter as any).category)
                            : (menteeLogs?.caseLogs ?? []);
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
                                        onClick={() => setExpandedCaseIds((current) => {
                                          const next = new Set(current);
                                          if (next.has(log.id)) next.delete(log.id); else next.add(log.id);
                                          return next;
                                        })}>
                                        {expanded ? "Hide details" : "View details"}
                                      </Button>
                                    </div>
                                  </TableCell>
                                </TableRow>
                                {expanded && <TableRow><TableCell id={`case-details-${log.id}`} colSpan={4} className="bg-slate-50 p-3">
                                  <CaseLogDetails caseLog={log} hideUhid={hideUhid} showReview medicalSummaryCaseFields={Boolean(config?.enabledFeatures?.medicalSummaryCaseFields)} microbiologyCaseFields={microbiologyCaseFields} customFieldDefinitions={caseLogFields} />
                                </TableCell></TableRow>}
                              </React.Fragment>
                            );
                          });
                        })()}
                      </TableBody>
                    </Table>
                  )}
                </TabsContent>

                {/* ── Clinical Works Tab ───────────────────────────────────── */}
                <TabsContent value="clinical-works" className="pt-3">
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
                          const rows = logFilter?.tab === "clinical-works"
                            ? (menteeLogs?.clinicalWorkLogs ?? []).filter((log: any) => log.category === (logFilter as any).category)
                            : (menteeLogs?.clinicalWorkLogs ?? []);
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
                  )}
                </TabsContent>

                {/* ── Procedure Logs Tab ───────────────────────────────────── */}
                <TabsContent value="proc-logs" className="pt-3">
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
                          const rows = logFilter?.tab === "proc-logs"
                            ? (menteeLogs?.procedureLogs ?? []).filter((log: any) =>
                              log.procedureName === (logFilter as any).name &&
                              log.procedureGroup === (logFilter as any).group
                            )
                            : (menteeLogs?.procedureLogs ?? []);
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
                                        onClick={() => setExpandedProcIds((current) => {
                                          const next = new Set(current);
                                          if (next.has(log.id)) next.delete(log.id); else next.add(log.id);
                                          return next;
                                        })}
                                      >
                                        {expanded ? "Hide details" : "View details"}
                                      </Button>
                                    </div>
                                  </TableCell>
                                </TableRow>
                                {expanded && (
                                  <TableRow>
                                    <TableCell id={`proc-details-${log.id}`} colSpan={4} className="bg-mist p-3">
                                      <div className="space-y-4 rounded-xl border border-line-soft bg-white p-4 sm:p-5">
                                        <section aria-labelledby={`proc-ctx-${log.id}`}>
                                          <h4 id={`proc-ctx-${log.id}`} className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Procedure &amp; patient context</h4>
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
                                          <section aria-labelledby={`proc-review-${log.id}`} className="border-t border-line-soft pt-4">
                                            <h4 id={`proc-review-${log.id}`} className="mb-3 text-xs font-bold uppercase tracking-wide text-forest">Faculty review</h4>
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
                                    </TableCell>
                                  </TableRow>
                                )}
                              </React.Fragment>
                            );
                          });
                        })()}
                      </TableBody>
                    </Table>
                  )}
                </TabsContent>

                {/* ── Academic Activity Tab ────────────────────────────────── */}
                <TabsContent value="acad-logs" className="pt-3">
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
                          const rows = logFilter?.tab === "acad-logs"
                            ? (menteeLogs?.academicLogs ?? []).filter((log: any) => log.activityType === (logFilter as any).activityType)
                            : (menteeLogs?.academicLogs ?? []);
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
                  )}
                </TabsContent>

                {/* ── Postings Tab ──────────────────────────────────────────── */}
                {!config?.enabledFeatures?.hidePostings && (
                <TabsContent value="postings" className="pt-3">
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
                        <div key={posting.id} className="rounded-xl border border-line-soft bg-white p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-semibold text-ink text-sm">{posting.ward}</p>
                              <p className="text-xs text-helper mt-0.5">{formatLogbookDate(posting.startDate)} – {formatLogbookDate(posting.endDate)}</p>
                              {posting.facultyRemarks && (
                                <p className="mt-1 text-xs text-soft-ink italic">Remarks: {posting.facultyRemarks}</p>
                              )}
                            </div>
                            <span className={`shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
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
                  <TabsContent value="awards" className="pt-3">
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
                          <div key={award.id} className="rounded-xl border border-line-soft bg-white p-4">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className="font-semibold text-ink text-sm">{award.description}</p>
                                <p className="text-xs text-helper mt-0.5">{formatLogbookDate(award.date)}</p>
                                {award.facultyRemarks && (
                                  <p className="mt-1 text-xs text-soft-ink italic">Remarks: {award.facultyRemarks}</p>
                                )}
                              </div>
                              <span className={`shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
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
                <TabsContent value="thesis" className="pt-3">
                  {menteeLoadErrors.thesis ? (
                    <div className="flex flex-wrap items-center justify-center gap-2 py-6 text-center">
                      <p role="alert" className="text-sm font-medium text-status-foreground">{menteeLoadErrors.thesis}</p>
                      {askMochiButton}
                    </div>
                  ) : !menteeThesis ? (
                    <p className="text-sm text-helper py-6 text-center">No thesis recorded yet, or this student's thesis is not assigned to you as guide.</p>
                  ) : (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-line-soft bg-white p-4">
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
                <TabsContent value="certifications" className="pt-3">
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
                        <div key={cert.id} className="rounded-xl border border-line-soft bg-white p-4">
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
                            <span className={`shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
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
                <TabsContent value="assessments" className="pt-3 space-y-5">
                  {monthlyAssessmentEnabled && (
                    <div className="rounded-xl border border-line-soft bg-white p-4 space-y-3">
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
                        <div key={assessment.id} className="rounded-xl border border-line-soft bg-white p-4">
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
                <TabsContent value="attendance" className="pt-3">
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
                          </>
                        );
                      })()}
                    </div>
                  ) : (
                    <div className="space-y-4">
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
                  )}
                </TabsContent>
              </Tabs>
            </div>
          )}
        </ResponsiveModalContent>
      </ResponsiveModal>
    </div>
  );
}

// ── FilterBanner ───────────────────────────────────────────────────────────────
// Renders the "Filtered by X — clear" control and the count-mismatch line
// for professor callers (never for HOD callers).

function FilterBanner({
  label,
  onClear,
  progressCount,
  filteredCount,
  callerIsHod,
}: {
  label: string;
  onClear: () => void;
  progressCount?: { verified: number; pending: number } | undefined;
  filteredCount: number;
  callerIsHod: boolean;
}) {
  const totalInProgress = progressCount
    ? progressCount.verified + progressCount.pending
    : null;

  // Count-mismatch: only visible to professor callers, and only when the counts differ.
  const showMismatch =
    !callerIsHod &&
    totalInProgress !== null &&
    filteredCount < totalInProgress;

  return (
    <div className="mb-3 rounded-lg border border-line-soft bg-mist px-4 py-2.5 flex items-center justify-between gap-3">
      <div>
        <span className="text-xs font-semibold text-forest">Filtered by: {label}</span>
        {showMismatch && (
          <p className="mt-0.5 text-[11px] text-helper">
            Showing {filteredCount} {filteredCount === 1 ? "entry" : "entries"} you supervised, of {totalInProgress} logged.
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={onClear}
        className="h-7 px-2 text-xs text-helper hover:text-ink gap-1 shrink-0"
      >
        <X className="h-3 w-3" /> Clear filter
      </Button>
    </div>
  );
}

// ── ProgressTabContent ─────────────────────────────────────────────────────────
// Renders the three chart sections plus summary tiles.
// Extracted to keep the main component readable.

type DeptProcedure = { id: number; name: string; group: string; required: number };
type CatalogItem = { id: number; name: string; value: string; required: number; period: "total" | "month" };

function ProgressTabContent({ studentId,
  progress,
  deptCaseCategories,
  deptProcedures,
  deptAcademics,
  deptClinicalCategories,
  features,
  showAllClinicalBars,
  setShowAllClinicalBars,
  showAllCaseBars,
  setShowAllCaseBars,
  showAllProcBars,
  setShowAllProcBars,
  showAllAcadBars,
  setShowAllAcadBars,
  onBarClick,
}: {
  studentId: number;
  progress: MenteeProgress;
  deptCaseCategories: CatalogItem[];
  deptProcedures: DeptProcedure[];
  deptAcademics: CatalogItem[];
  deptClinicalCategories: CatalogItem[];
  features: Record<string, boolean>;
  showAllClinicalBars: boolean;
  setShowAllClinicalBars: (v: boolean) => void;
  showAllCaseBars: boolean;
  setShowAllCaseBars: (v: boolean) => void;
  showAllProcBars: boolean;
  setShowAllProcBars: (v: boolean) => void;
  showAllAcadBars: boolean;
  setShowAllAcadBars: (v: boolean) => void;
  onBarClick: (filter: LogFilter) => void;
}) {
  // Sections follow the department's own settings, so a department without case or
  // procedure logs (e.g. one that logs clinical work instead) never shows them.
  const showCases = !features.hideCaseLogs;
  const showProcedures = !features.hideProcedureLogs;
  const showClinical = !!features.clinicalWorks;
  const clinicalProgress = progress.clinicalWorks ?? [];

  // ── Check: student has no logs at all ────────────────────────────────────────
  const totalLogs =
    (showCases ? progress.caseCategories.reduce((s, c) => s + c.verified + c.pending, 0) : 0) +
    (showProcedures ? progress.procedures.reduce((s, p) => s + p.verified + p.pending, 0) : 0) +
    (showClinical ? clinicalProgress.reduce((s, c) => s + c.verified + c.pending, 0) : 0) +
    progress.academics.reduce((s, a) => s + a.verified + a.pending, 0);

  if (totalLogs === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileText />
          </EmptyMedia>
          <EmptyTitle>No logs yet</EmptyTitle>
          <EmptyDescription>
            This student has not submitted any logs yet.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  // ── Join: case categories ─────────────────────────────────────────────────────
  // Catalog items with required === 0 are "not tracked" — do not render a bar.
  // Items from progress absent in catalog render with no target and label "Not in current catalog".
  type CaseBarItem = {
    key: string;
    label: string;
    verified: number;
    pending: number;
    required: number | null; // null = no catalog entry
    inCatalog: boolean;
    done: boolean;
  };

  const caseBarItems: CaseBarItem[] = [];
  // Catalog-ordered items first
  for (const cat of deptCaseCategories) {
    if (cat.required === 0) continue; // not tracked
    
    const matches = progress.caseCategories.filter(
      (c) => c.value?.trim().toLowerCase() === cat.value?.trim().toLowerCase()
    );
    const verified = matches.reduce((sum, m) => sum + (m.verified ?? 0), 0);
    const pending = matches.reduce((sum, m) => sum + (m.pending ?? 0), 0);

    caseBarItems.push({
      key: cat.value,
      label: cat.name,
      verified,
      pending,
      required: cat.required,
      inCatalog: true,
      done: verified >= cat.required,
    });
  }
  // Uncatalogued items (present in progress but absent from catalog, or value === null)
  for (const item of progress.caseCategories) {
    const key = item.value ?? "__null__";
    const alreadyIncluded = deptCaseCategories.some(
      (c) => c.value?.trim().toLowerCase() === item.value?.trim().toLowerCase() && c.required > 0
    );
    if (!alreadyIncluded) {
      caseBarItems.push({
        key,
        label: item.value === null ? "Uncategorised" : item.value,
        verified: item.verified,
        pending: item.pending,
        required: null,
        inCatalog: false,
        done: false,
      });
    }
  }

  // ── Join: procedures ──────────────────────────────────────────────────────────
  type ProcBarItem = {
    key: string;
    group: string;
    label: string;
    verified: number;
    pending: number;
    required: number | null;
    inCatalog: boolean;
    done: boolean;
    byCompetency: { level: string; verified: number; pending: number }[];
  };

  // Build a lookup for catalog procedures keyed by group+name
  const deptProcMap = new Map<string, DeptProcedure>();
  for (const p of deptProcedures) {
    deptProcMap.set(`${p.group}\0${p.name}`, p);
  }
  // Separate map restricted to required > 0 — used only by the uncatalogued fallback loop
  // so that a procedure with required === 0 is NOT treated as "already included"
  // when it has real logged counts (Fix 1b).
  const deptProcTrackedMap = new Map<string, DeptProcedure>();
  for (const p of deptProcedures) {
    if (p.required > 0) deptProcTrackedMap.set(`${p.group}\0${p.name}`, p);
  }

  const procBarItems: ProcBarItem[] = [];
  // Catalog-ordered items first (only those with required > 0)
  for (const dp of deptProcedures) {
    if (dp.required === 0) continue;
    const match = progress.procedures.find((p) => p.group === dp.group && p.name === dp.name);
    const verified = match?.verified ?? 0;
    const pending = match?.pending ?? 0;
    procBarItems.push({
      key: `${dp.group}\0${dp.name}`,
      group: dp.group,
      label: dp.name,
      verified,
      pending,
      required: dp.required,
      inCatalog: true,
      done: verified >= dp.required,
      byCompetency: match?.byCompetency ?? [],
    });
  }
  // Uncatalogued procedures — compare against deptProcTrackedMap (required > 0 only)
  // so a procedure whose catalog entry has required === 0 still appears as a bar.
  for (const item of progress.procedures) {
    const key = `${item.group}\0${item.name}`;
    if (!deptProcTrackedMap.has(key)) {
      procBarItems.push({
        key,
        group: item.group,
        label: item.name,
        verified: item.verified,
        pending: item.pending,
        required: null,
        inCatalog: false,
        done: false,
        byCompetency: item.byCompetency,
      });
    }
  }

  // ── Join: academics ───────────────────────────────────────────────────────────
  type AcadBarItem = {
    key: string;
    label: string;
    verified: number;
    pending: number;
    required: number | null;
    inCatalog: boolean;
    done: boolean;
  };

  const acadBarItems: AcadBarItem[] = [];
  for (const cat of deptAcademics) {
    if (cat.required === 0) continue;
    const match = progress.academics.find((a) => a.value === cat.value);
    const verified = match?.verified ?? 0;
    const pending = match?.pending ?? 0;
    acadBarItems.push({
      key: cat.value,
      label: cat.name,
      verified,
      pending,
      required: cat.required,
      inCatalog: true,
      done: verified >= cat.required,
    });
  }
  for (const item of progress.academics) {
    const alreadyIncluded = deptAcademics.some((a) => a.value === item.value && a.required > 0);
    if (!alreadyIncluded) {
      acadBarItems.push({
        key: item.value,
        label: deptAcademics.find((category) => category.value === item.value)?.name ?? item.value,
        verified: item.verified,
        pending: item.pending,
        required: null,
        inCatalog: deptAcademics.some((category) => category.value === item.value),
        done: false,
      });
    }
  }

  // ── Join: clinical work ───────────────────────────────────────────────────────
  // Categories with a minimum get a target bar. Logged categories without one still show,
  // as "No minimum set" (in the catalog) or "Not in current catalog" (removed since).
  const clinicalBarItems: ProgressSectionItem[] = [];
  for (const cat of deptClinicalCategories) {
    if (cat.required === 0 || cat.period !== "total") continue;
    const match = clinicalProgress.find((c) => c.value === cat.value);
    const verified = match?.verified ?? 0;
    clinicalBarItems.push({ key: cat.value, label: cat.name, verified, pending: match?.pending ?? 0,
      required: cat.required, inCatalog: true, done: verified >= cat.required });
  }
  for (const item of clinicalProgress) {
    if (clinicalBarItems.some((bar) => bar.key === item.value)) continue;
    const cat = deptClinicalCategories.find((c) => c.value === item.value);
    clinicalBarItems.push({ key: item.value, label: cat?.name ?? item.value, verified: item.verified, pending: item.pending,
      required: null, inCatalog: !!cat, done: false });
  }

  // ── Summary tile counts ───────────────────────────────────────────────────────
  const sumOf = (rows: { verified: number; pending: number }[]) => ({
    verified: rows.reduce((s, r) => s + r.verified, 0), pending: rows.reduce((s, r) => s + r.pending, 0) });
  const tiles = [
    ...(showCases ? [{ key: "cases", label: "Cases Logged", ...sumOf(progress.caseCategories) }] : []),
    ...(showProcedures ? [{ key: "procedures", label: "Procedures Logged", ...sumOf(progress.procedures) }] : []),
    ...(showClinical ? [{ key: "clinical-works", label: "Clinical Work Logged", ...sumOf(clinicalProgress) }] : []),
    { key: "academics", label: "Academic Activities", ...sumOf(progress.academics) },
  ];

  // ── Group procedures by group name ────────────────────────────────────────────
  const procGroups: Map<string, ProcBarItem[]> = new Map();
  for (const item of procBarItems) {
    if (!procGroups.has(item.group)) procGroups.set(item.group, []);
    procGroups.get(item.group)!.push(item);
  }

  return (
    <div className="space-y-6">
      {/* Summary tiles */}
      <div data-tour="faculty-progress-summary" className={`grid grid-cols-2 gap-2 sm:gap-4 ${tiles.length >= 3 ? "sm:grid-cols-3" : ""}`}>
        {tiles.map((tile) => {
          const accent = getCategoryAccent(tile.key);
          return (
            <div key={tile.label} className={`rounded-xl border border-line-soft ${accent.cardTint} bg-white p-3 text-center shadow-xs sm:p-4`}>
              <p className={`metric-value ${accent.text}`}>{tile.verified + tile.pending}</p>
              <p className="metric-label mt-1">{tile.label}</p>
              <p className="mt-1 text-[11px] text-helper">{tile.verified} verified · {tile.pending} pending</p>
            </div>
          );
        })}
      </div>

      {/* ── Section 1: Case Categories ── */}
      {showCases && <div data-tour="faculty-progress-cases" className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">Case Categories</h3>
        {caseBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No case categories configured for this department.
          </p>
        ) : (
          <>
            <ProgressSection
              items={caseBarItems.slice(0, showAllCaseBars ? undefined : 8)}
              onItemClick={(item) =>
                onBarClick({
                  tab: "case-logs",
                  category: item.key === "__null__" ? null : item.key,
                  label: item.label,
                })
              }
            />
            {caseBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllCaseBars(!showAllCaseBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllCaseBars ? "Show less" : `Show all ${caseBarItems.length} categories`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>}

      {/* ── Section 2: Procedures (grouped) ── */}
      {showProcedures && <div data-tour="faculty-progress-procedures" className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">Procedures</h3>
        <CompletionTargets studentId={studentId} revision={progress} legacy={<>
        {procBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No procedures configured for this department.
          </p>
        ) : (
          <>
            {Array.from(procGroups.entries()).map(([group, items]) => (
              <div key={group} className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-forest">{group}</p>
                <ProgressSection
                  items={items.slice(0, showAllProcBars ? undefined : 8)}
                  onItemClick={(item) =>
                    onBarClick({
                      tab: "proc-logs",
                      group: item.group ?? group,
                      name: item.label,
                      label: item.label,
                    })
                  }
                />
              </div>
            ))}
            {procBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllProcBars(!showAllProcBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllProcBars ? "Show less" : `Show all ${procBarItems.length} procedures`}
                </Button>
              </div>
            )}
          </>
        )}
        </>} />
      </div>}

      {/* ── Section 3: Clinical Work ── */}
      {showClinical && <div data-tour="faculty-progress-clinical" className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">Clinical Work</h3>
        {clinicalBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No clinical work minimums set and nothing logged yet.
          </p>
        ) : (
          <>
            <ProgressSection
              items={clinicalBarItems.slice(0, showAllClinicalBars ? undefined : 8)}
              onItemClick={(item) => onBarClick({ tab: "clinical-works", category: item.key, label: item.label })}
            />
            {clinicalBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllClinicalBars(!showAllClinicalBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllClinicalBars ? "Show less" : `Show all ${clinicalBarItems.length} categories`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>}

      {/* ── Section 4: Academic Activities ── */}
      <div data-tour="faculty-progress-academics" className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">Academic Activities</h3>
        {acadBarItems.length === 0 ? (
          <p className="text-xs text-helper rounded-xl border border-dashed border-line-soft p-4 text-center">
            No academic activities configured for this department.
          </p>
        ) : (
          <>
            <ProgressSection
              items={acadBarItems.slice(0, showAllAcadBars ? undefined : 8)}
              onItemClick={(item) =>
                onBarClick({
                  tab: "acad-logs",
                  activityType: item.key,
                  label: item.label,
                })
              }
            />
            {acadBarItems.length > 8 && (
              <div className="mt-1 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllAcadBars(!showAllAcadBars)}
                  className="text-helper hover:text-ink"
                >
                  {showAllAcadBars ? "Show less" : `Show all ${acadBarItems.length} activities`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── ProgressSection ────────────────────────────────────────────────────────────
// Replaces the old ProgressBar with a Recharts vertical stacked BarChart.
// Renders all items for a section sharing a single X-axis scale.

type ProgressSectionItem = {
  key: string;
  label: string;
  verified: number;
  pending: number;
  required: number | null;
  inCatalog: boolean;
  done: boolean;
  group?: string;
  byCompetency?: { level: string; verified: number; pending: number }[];
};

const progressChartConfig = {
  verified: { label: "Verified", color: "var(--chart-1)" },
  pending: { label: "Pending", color: "var(--chart-2)" },
  remaining: { label: "Remaining", color: "#e2e8f0" },
} satisfies ChartConfig;

function ProgressSection({
  items,
  onItemClick,
}: {
  items: ProgressSectionItem[];
  onItemClick: (item: any) => void;
}) {
  // A 600px-wide chart cannot fit a phone; show the same numbers as a tappable list.
  const isMobile = useIsMobile();
  const animateDemo = useDemoMotionEnabled();
  const pendingPatternId = React.useId();
  if (isMobile) return <ProgressList items={items} onItemClick={onItemClick} />;
  const chartData = items.map((item) => {
    const total = item.verified + item.pending;
    const remaining = item.required !== null ? Math.max(item.required - total, 0) : 0;
    return {
      ...item,
      name: item.label,
      verifiedVal: item.verified,
      pendingVal: item.pending,
      remainingVal: remaining,
    };
  });

  const chartHeight = Math.max(items.length * 45 + 30, 100);

  return (
    <div className="w-full overflow-x-auto">
      <div style={{ height: chartHeight, minWidth: "600px", width: "100%" }}>
        <ChartContainer config={progressChartConfig} className="h-full w-full">
          <BarChart
            data={chartData}
            layout="vertical"
            margin={{ top: 5, right: 20, left: 0, bottom: 5 }}
          >
            <defs>
              <pattern id={pendingPatternId} width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="var(--tone-amber-soft)" />
                <path d="M0 6L6 0" stroke="var(--chart-2)" strokeWidth="1.5" />
              </pattern>
            </defs>
            <XAxis type="number" hide />
            <YAxis
              dataKey="name"
              type="category"
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 12, fill: "var(--gothos-muted)" }}
              width={160}
            />
            <ChartTooltip
              cursor={{ fill: "var(--gothos-mist)" }}
              content={({ active, payload }) => {
                if (!active || !payload || !payload.length) return null;
                const data = payload[0].payload;
                const isDone = data.done && data.required !== null;
                const vColor = isDone ? "bg-emerald-600" : "bg-emerald-500";
                const pColor = "bg-amber-500";

                return (
                  <div className="min-w-[200px] rounded-xl border border-line-soft bg-white p-3 shadow-lg z-50">
                    <p className="mb-2.5 text-sm font-bold text-ink">{data.name}</p>
                    <div className="space-y-1.5 text-xs text-soft-ink">
                      <div className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2.5 w-2.5 rounded-sm ${vColor}`}></span>Verified:
                        </span>
                        <span className="font-semibold text-ink">{data.verifiedVal}</span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2.5 w-2.5 rounded-sm ${pColor}`}></span>Pending:
                        </span>
                        <span className="font-semibold text-ink">{data.pendingVal}</span>
                      </div>
                      {data.required !== null ? (
                        <>
                          <div className="flex items-center justify-between gap-4">
                            <span className="flex items-center gap-1.5">
                              <span className="h-2.5 w-2.5 rounded-sm bg-slate-200 border border-slate-300"></span>Remaining:
                            </span>
                            <span className="font-semibold text-ink">{data.remainingVal}</span>
                          </div>
                          <div className="mt-2.5 flex items-center justify-between gap-4 border-t border-line-soft pt-2.5 text-sm font-bold text-ink">
                            <span>Target:</span>
                            <span>{data.required}</span>
                          </div>
                        </>
                      ) : (
                        <div className="mt-2 border-t border-line-soft pt-2 text-[10px] italic text-helper">
                          {data.inCatalog ? "No minimum set" : "Not in current catalog"}
                        </div>
                      )}
                      {data.byCompetency && data.byCompetency.length > 0 && (
                        <div className="mt-2.5 border-t border-line-soft pt-2.5">
                          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-helper">
                            By Competency
                          </p>
                          <div className="space-y-1.5">
                            {data.byCompetency.map((comp: any) => (
                              <div key={comp.level} className="flex items-center justify-between gap-4 text-[11px]">
                                <span className="max-w-[140px] truncate text-soft-ink">{comp.level}</span>
                                <span className="whitespace-nowrap font-semibold text-ink">
                                  {comp.verified}V · {comp.pending}P
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              }}
            />
            <Bar
              dataKey="verifiedVal"
              stackId="a"
              isAnimationActive={animateDemo}
              animationDuration={650}
              onClick={(_, index) => onItemClick(items[index])}
            >
              {chartData.map((entry, index) => {
                const isDone = entry.done && entry.required !== null;
                return (
                  <Cell
                    key={`cell-ver-${index}`}
                    fill={isDone ? "#059669" : "#10b981"}
                    className="cursor-pointer"
                  />
                );
              })}
            </Bar>
            <Bar
              dataKey="pendingVal"
              stackId="a"
              isAnimationActive={animateDemo}
              animationDuration={650}
              onClick={(_, index) => onItemClick(items[index])}
            >
              {chartData.map((entry) => (
                <Cell key={entry.key} fill={`url(#${pendingPatternId})`} className="cursor-pointer" />
              ))}
            </Bar>
            <Bar
              dataKey="remainingVal"
              stackId="a"
              fill="#e2e8f0"
              stroke="#cbd5e1"
              strokeWidth={1}
              radius={[0, 4, 4, 0]}
              isAnimationActive={animateDemo}
              animationDuration={650}
              onClick={(_, index) => onItemClick(items[index])}
              className="cursor-pointer"
            />
          </BarChart>
        </ChartContainer>
      </div>
    </div>
  );
}

function ProgressList({
  items,
  onItemClick,
}: {
  items: ProgressSectionItem[];
  onItemClick: (item: any) => void;
}) {
  const animateDemo = useDemoMotionEnabled();
  return (
    <ul className="space-y-2">
      {items.map((item) => {
        const scale = item.required ?? Math.max(item.verified + item.pending, 1);
        const verifiedPct = Math.min((item.verified / scale) * 100, 100);
        const pendingPct = Math.min((item.pending / scale) * 100, 100 - verifiedPct);
        return (
          <li key={item.key}>
            <button type="button" onClick={() => onItemClick(item)} className="w-full rounded-xl border border-line-soft bg-white p-3 text-left transition-colors active:bg-mist">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-sm font-medium leading-snug text-ink">{item.label}</span>
                <span className="shrink-0 text-xs font-semibold text-ink">
                  {item.required !== null ? `${item.verified} / ${item.required}` : `${item.verified} verified`}
                </span>
              </div>
              <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-sage" aria-hidden>
                <div className={`bg-forest ${animateDemo ? "demo-progress-fill" : ""}`} style={{ width: `${verifiedPct}%` }} />
                <div className={`bg-ochre ${animateDemo ? "demo-progress-fill" : ""}`} style={{ width: `${pendingPct}%` }} />
              </div>
              <p className="mt-1.5 text-[11px] text-helper">
                {item.pending} pending
                {item.required === null && ` · ${item.inCatalog ? "No minimum set" : "Not in current catalog"}`}
                {item.byCompetency && item.byCompetency.length > 0 && ` · ${item.byCompetency.map((c) => `${c.level}: ${c.verified}V ${c.pending}P`).join(", ")}`}
              </p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── Shared badge helpers (unchanged from original) ────────────────────────────

function renderShortfallBadge(status: string) {
  switch (status) {
    case "on_track":
      return <Badge className={`${statusBadgeClasses("on_track")} text-[10px]`}>On Track</Badge>;
    case "behind":
      return <Badge className={`${statusBadgeClasses("behind")} text-[10px]`}>Behind</Badge>;
    case "not_tracked":
      return <Badge variant="outline" className="text-helper text-[10px]">No targets set</Badge>;
    default:
      return <Badge className={`${statusBadgeClasses("at_risk")} text-[10px]`}>At Risk</Badge>;
  }
}

function renderLogStatusBadge(status: string) {
  switch (status) {
    case "verified":
      return <Badge className={`${statusBadgeClasses("verified")} text-[10px]`}>Verified</Badge>;
    case "rejected":
      return <Badge className={`${statusBadgeClasses("rejected")} text-[10px]`}>Rejected</Badge>;
    default:
      return <Badge className={`${statusBadgeClasses("pending")} text-[10px]`}>Pending</Badge>;
  }
}

// ── PostingReviewForm ───────────────────────────────────────────────────────────

function PostingReviewForm({ posting, studentId, busy, onDone }: {
  posting: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState(posting.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/postings/${posting.id}/review`, { status, remarks: remarks || undefined });
      toast.success(status === "verified" ? "Posting verified" : "Posting rejected");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  if (posting.status !== "pending") return null;

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-2">
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <div className="flex gap-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("verified")}>
          <CheckCircle2 className="h-3.5 w-3.5" /> Verify
        </Button>
        <Button size="sm" variant="outline" className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("rejected")}>
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

// ── ThesisReviewForm ────────────────────────────────────────────────────────────

function ThesisReviewForm({ thesis, studentId, busy, onDone }: {
  thesis: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [protocolStatus, setProtocolStatus] = React.useState(thesis.protocolStatus ?? "pending");
  const [midTermStatus, setMidTermStatus] = React.useState(thesis.midTermStatus ?? "pending");
  const [finalStatus, setFinalStatus] = React.useState(thesis.finalSubmissionStatus ?? "pending");
  const [remarks, setRemarks] = React.useState(thesis.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit() {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/thesis/review`, {
        protocolStatus, midTermStatus, finalSubmissionStatus: finalStatus,
        remarks: remarks || undefined,
      });
      toast.success("Thesis milestones updated");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  const statusOpts = ["pending", "submitted", "approved"] as const;

  return (
    <div className="rounded-xl border border-line-soft bg-mist p-4 space-y-3">
      <p className="text-xs font-semibold text-ink">Update milestone statuses</p>
      <div className="grid grid-cols-3 gap-3">
        {([["Protocol", protocolStatus, setProtocolStatus], ["Mid-Term", midTermStatus, setMidTermStatus], ["Final Submission", finalStatus, setFinalStatus]] as const).map(([label, val, setter]) => (
          <div key={label}>
            <label className="text-[10px] font-semibold text-helper uppercase">{label}</label>
            <select className="mt-1 w-full rounded-md border border-input bg-white px-2 py-1 text-xs" value={val} onChange={(e) => (setter as any)(e.target.value)}>
              {statusOpts.map((o) => <option key={o} value={o}>{o.charAt(0).toUpperCase() + o.slice(1)}</option>)}
            </select>
          </div>
        ))}
      </div>
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={submit}>
        <CheckCircle2 className="h-3.5 w-3.5" /> Save milestone update
      </Button>
    </div>
  );
}

// ── CertReviewForm ─────────────────────────────────────────────────────────────

function CertReviewForm({ cert, studentId, busy, onDone }: {
  cert: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState(cert.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/certifications/${cert.id}/review`, { status, remarks: remarks || undefined });
      toast.success(status === "verified" ? "Certification verified" : "Certification rejected");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  if (cert.status !== "pending") return null;

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-2">
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <div className="flex gap-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("verified")}>
          <CheckCircle2 className="h-3.5 w-3.5" /> Verify
        </Button>
        <Button size="sm" variant="outline" className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("rejected")}>
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

// ── AwardReviewForm ────────────────────────────────────────────────────────────

function AwardReviewForm({ award, studentId, busy, onDone }: {
  award: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState(award.facultyRemarks ?? "");
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/awards/${award.id}/review`, { status, remarks: remarks || undefined });
      toast.success(status === "verified" ? "Award verified" : "Award rejected");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally { setSubmitting(false); }
  }

  if (award.status !== "pending") return null;

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-2">
      <Textarea
        placeholder="Optional remarks for the student…"
        className="text-xs min-h-[60px]"
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={4000}
      />
      <div className="flex gap-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("verified")}>
          <CheckCircle2 className="h-3.5 w-3.5" /> Verify
        </Button>
        <Button size="sm" variant="outline" className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5" disabled={submitting || busy} onClick={() => submit("rejected")}>
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

// ── AssessmentEditForm ─────────────────────────────────────────────────────────────

function AssessmentEditForm({ assessment, studentId, busy, onDone }: {
  assessment: any; studentId: number; busy: boolean; onDone: () => void;
}) {
  const [examName, setExamName] = React.useState(assessment.examName || "");
  const [marks, setMarks] = React.useState(String(assessment.marks ?? ""));
  const [submitting, setSubmitting] = React.useState(false);
  const [editing, setEditing] = React.useState(false);

  async function submit() {
    if (!examName || marks === "") return;
    setSubmitting(true);
    try {
      await apiPatch(`/api/students/${studentId}/assessments/${assessment.id}`, { 
        examName, 
        marks: parseInt(marks, 10)
      });
      toast.success("Assessment updated");
      setEditing(false);
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to update assessment");
    } finally { setSubmitting(false); }
  }

  async function handleDelete() {
    if (!window.confirm("Are you sure you want to completely remove this assessment?")) return;
    setSubmitting(true);
    try {
      await apiDelete(`/api/students/${studentId}/assessments/${assessment.id}`);
      toast.success("Assessment removed");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to remove assessment");
      setSubmitting(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex items-center gap-1 mt-3 border-t border-line-soft pt-3">
        <Button variant="ghost" size="sm" className="h-7 text-xs text-forest hover:text-forest hover:bg-mist gap-1.5 px-2" onClick={() => setEditing(true)}>
          <Pencil className="h-3.5 w-3.5" /> Edit Score
        </Button>
        <Button variant="ghost" size="sm" className="h-7 text-xs text-status-foreground hover:text-status-foreground hover:bg-status gap-1.5 px-2" disabled={submitting || busy} onClick={handleDelete}>
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-3 border-t border-line-soft pt-3 space-y-3 bg-mist -mx-4 px-4 pb-1 rounded-b-xl">
      <div className="grid grid-cols-[1fr_80px] gap-2">
        <Input 
          value={examName} 
          onChange={(e) => setExamName(e.target.value)} 
          placeholder="Exam Name" 
          className="text-xs h-8 bg-white" 
        />
        <Input 
          type="number"
          value={marks} 
          onChange={(e) => setMarks(e.target.value)} 
          placeholder="Marks" 
          className="text-xs h-8 bg-white text-center" 
          min="0" max="100"
        />
      </div>
      <div className="flex items-center gap-2 pb-2">
        <Button size="sm" className="bg-forest hover:bg-deep text-white text-xs gap-1.5 h-7 px-4" disabled={submitting || busy || !examName || marks === ""} onClick={submit}>
          Save Changes
        </Button>
        <Button size="sm" variant="ghost" className="text-helper text-xs h-7" disabled={submitting || busy} onClick={() => {
          setEditing(false);
          setExamName(assessment.examName || "");
          setMarks(String(assessment.marks ?? ""));
        }}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ── ProcedureLogReviewForm ─────────────────────────────────────────────────────────

function ProcedureLogReviewForm({
  correction, reviewedAt, pilot, policyLoaded, logId,
  studentId,
  competencyLevels,
  procedureExperience,
  initialCompetency,
  onDone,
}: {
  correction?:boolean; reviewedAt?:string|null; pilot?: boolean; policyLoaded: boolean; logId: number;
  studentId: number;
  competencyLevels: any[];
  procedureExperience: boolean;
  initialCompetency?: string;
  onDone: () => void;
}) {
  const [remarks, setRemarks] = React.useState("");
  const defaultCompetency = React.useMemo(() => {
    if (pilot) return "";
    if (initialCompetency && competencyLevels?.some((c) => c.value === initialCompetency)) {
      return initialCompetency;
    }
    return competencyLevels?.[0]?.value || "";
  }, [initialCompetency, competencyLevels,pilot]);
  const [competencyOverride, setCompetencyOverride] = React.useState(defaultCompetency);
  React.useEffect(() => {
    setCompetencyOverride(defaultCompetency);
  }, [defaultCompetency,logId]);
  const [submitting, setSubmitting] = React.useState(false);

  async function submit(status: "verified" | "rejected") {
    if(status==="verified" && (!policyLoaded || (pilot && !competencyOverride))) {toast.error("Confirm the role performed");return;}
    setSubmitting(true);
    try {
      if(correction){
        if(status!=="verified")throw new Error("Only the confirmed role can be corrected.");
        await apiPost("/api/completion/procedures/"+logId+"/confirm-role",{role:competencyOverride,expectedReviewedAt:reviewedAt??null});
      } else await apiPatch(`/api/logs/procedure/${logId}/review`, {
        status,
        comments: remarks || undefined,
        ...(procedureExperience && competencyOverride ? { facultyVerifiedLevel: competencyOverride } : {}),
      });
      toast.success(status === "verified" ? "Procedure log verified" : "Revision requested for procedure log");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Failed to save review");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mt-4 border-t border-line-soft pt-4 space-y-3 bg-mist p-4 rounded-xl border">
      <h5 className="text-xs font-bold uppercase tracking-wide text-forest">Faculty Evaluation</h5>

      {procedureExperience && competencyLevels && competencyLevels.length > 0 && (
        <div className="space-y-1.5 max-w-sm">
          <label className="text-xs font-semibold text-ink">Verified Competency Level</label>
          <Select value={competencyOverride} onValueChange={setCompetencyOverride}>
            <SelectTrigger className="text-xs h-8 bg-white">
              <SelectValue placeholder="Select competency level" />
            </SelectTrigger>
            <SelectContent>
              {competencyLevels.map((c) => (
                <SelectItem key={c.id || c.value} value={c.value}>{c.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-ink">Faculty Remarks</label>
        <Textarea
          rows={2}
          placeholder="Add constructive feedback or remarks for the student..."
          className="text-xs bg-white min-h-[60px]"
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          maxLength={4000}
        />
      </div>

      <div className="flex items-center gap-2 pt-1">
        <Button
          size="sm"
          className="bg-forest hover:bg-deep text-white text-xs gap-1.5 font-semibold"
          disabled={submitting}
          onClick={() => submit("verified")}
        >
          <CheckCircle2 className="h-4 w-4" /> Verify Procedure
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="border-status-border text-status-foreground hover:bg-status text-xs gap-1.5 font-semibold"
          disabled={submitting}
          onClick={() => submit("rejected")}
        >
          <XCircle className="h-4 w-4" /> Request Revision
        </Button>
      </div>
    </div>
  );
}


function FacultyYearlyAttendanceSection({ allStudents }: { allStudents: any[] }) {
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [studentRows, setStudentRows] = React.useState<Array<{
    studentId: number;
    name: string;
    rollNumber: string;
    year1: string;
    year2: string;
    year3: string;
    y1Verifier?: string | null;
    y2Verifier?: string | null;
    y3Verifier?: string | null;
  }>>([]);

  const loadYearlyAttendance = React.useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiGet<{ students: any[] }>(`/api/professors/yearly-attendance`);
      if (resp && Array.isArray(resp.students) && resp.students.length > 0) {
        setStudentRows(resp.students.map((s: any) => ({
          studentId: s.studentId,
          name: s.name,
          rollNumber: s.rollNumber || "—",
          year1: s.year1?.percentage != null ? String(s.year1.percentage) : "",
          year2: s.year2?.percentage != null ? String(s.year2.percentage) : "",
          year3: s.year3?.percentage != null ? String(s.year3.percentage) : "",
          y1Verifier: s.year1?.verifierName || null,
          y2Verifier: s.year2?.verifierName || null,
          y3Verifier: s.year3?.verifierName || null,
        })));
      } else {
        setStudentRows(allStudents.map((s) => ({
          studentId: s.id,
          name: s.name,
          rollNumber: s.registrationNumber || "—",
          year1: "",
          year2: "",
          year3: "",
          y1Verifier: null,
          y2Verifier: null,
          y3Verifier: null,
        })));
      }
    } catch (err: any) {
      console.error("Failed to load yearly attendance:", err);
      setStudentRows(allStudents.map((s) => ({
        studentId: s.id,
        name: s.name,
        rollNumber: s.registrationNumber || "—",
        year1: "",
        year2: "",
        year3: "",
        y1Verifier: null,
        y2Verifier: null,
        y3Verifier: null,
      })));
    } finally {
      setLoading(false);
    }
  }, [allStudents]);

  React.useEffect(() => {
    loadYearlyAttendance();
  }, [loadYearlyAttendance]);

  const updateYearPercentage = (studentId: number, year: "year1" | "year2" | "year3", val: string) => {
    setStudentRows((prev) =>
      prev.map((r) => (r.studentId === studentId ? { ...r, [year]: val } : r))
    );
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      const records: any[] = [];
      for (const row of studentRows) {
        if (row.year1 !== "") {
          records.push({ studentId: row.studentId, year: 1, percentage: parseFloat(row.year1) });
        }
        if (row.year2 !== "") {
          records.push({ studentId: row.studentId, year: 2, percentage: parseFloat(row.year2) });
        }
        if (row.year3 !== "") {
          records.push({ studentId: row.studentId, year: 3, percentage: parseFloat(row.year3) });
        }
      }

      await apiPost("/api/professors/yearly-attendance", { records });
      toast.success("Yearly attendance percentages saved successfully");
      await loadYearlyAttendance();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save yearly attendance");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-line-soft shadow-sm bg-white">
      <CardHeader className="border-b border-line-soft pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle className="text-lg font-bold text-ink flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-forest" />
              Yearly Attendance Marking
            </CardTitle>
            <p className="text-xs text-helper mt-1">
              Log and update annual attendance percentages for all postgraduate trainees across training years.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={loadYearlyAttendance} disabled={loading || saving} className="text-xs h-9">
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={handleSaveAll}
              disabled={loading || saving || studentRows.length === 0}
              className="bg-forest hover:bg-deep text-white font-semibold text-xs h-9 px-4 gap-1.5"
            >
              <CheckCircle2 className="h-4 w-4" />
              {saving ? "Saving..." : "Save All Attendance"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="py-12 flex justify-center items-center">
            <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
          </div>
        ) : studentRows.length === 0 ? (
          <div className="py-12 text-center text-sm text-helper">
            No students found in department.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs font-semibold">Trainee</TableHead>
                  <TableHead className="text-xs font-semibold">Roll Number</TableHead>
                  <TableHead className="text-xs font-semibold">Year 1 Attendance (%)</TableHead>
                  <TableHead className="text-xs font-semibold">Year 2 Attendance (%)</TableHead>
                  <TableHead className="text-xs font-semibold">Year 3 Attendance (%)</TableHead>
                  <TableHead className="text-xs font-semibold">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {studentRows.map((r) => {
                  const recordedCount = [r.year1, r.year2, r.year3].filter((y) => y !== "").length;
                  return (
                    <TableRow key={r.studentId} className="hover:bg-mist">
                      <TableCell className="text-xs font-bold text-ink py-3">
                        {r.name}
                      </TableCell>
                      <TableCell className="text-xs text-soft-ink py-3 font-mono">
                        {r.rollNumber}
                      </TableCell>
                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-1.5 max-w-[130px]">
                          <Input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={r.year1}
                            onChange={(e) => updateYearPercentage(r.studentId, "year1", e.target.value)}
                            placeholder="e.g. 85"
                            className="text-xs h-8"
                          />
                          <span className="text-xs font-semibold text-helper">%</span>
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-1.5 max-w-[130px]">
                          <Input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={r.year2}
                            onChange={(e) => updateYearPercentage(r.studentId, "year2", e.target.value)}
                            placeholder="e.g. 90"
                            className="text-xs h-8"
                          />
                          <span className="text-xs font-semibold text-helper">%</span>
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5">
                        <div className="flex items-center gap-1.5 max-w-[130px]">
                          <Input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={r.year3}
                            onChange={(e) => updateYearPercentage(r.studentId, "year3", e.target.value)}
                            placeholder="e.g. 92"
                            className="text-xs h-8"
                          />
                          <span className="text-xs font-semibold text-helper">%</span>
                        </div>
                      </TableCell>
                      <TableCell className="py-3">
                        {recordedCount > 0 ? (
                          <Badge className="border-status-border bg-status text-[11px] font-semibold text-status-foreground">
                            <CheckCircle2 className="mr-1 h-3 w-3" /> {recordedCount}/3 Years Saved
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[11px] text-helper">
                            Not entered
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function FacultyDailyAttendanceSection({ allStudents }: { allStudents: any[] }) {
  const [selectedDate, setSelectedDate] = React.useState(todayForInput());
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [studentRows, setStudentRows] = React.useState<Array<{
    studentId: number;
    name: string;
    rollNumber: string;
    status: "present" | "absent" | "half_day" | "leave";
    clockIn?: string;
    clockOut?: string;
  }>>([]);

  const loadAttendanceForDate = React.useCallback(async (date: string) => {
    setLoading(true);
    try {
      const resp = await apiGet<{ date: string; students: any[] }>(`/api/professors/attendance?date=${date}`);
      if (resp && Array.isArray(resp.students) && resp.students.length > 0) {
        setStudentRows(resp.students.map((s: any) => ({
          studentId: s.studentId,
          name: s.name,
          rollNumber: s.rollNumber || s.registrationNumber || "—",
          status: s.status || "present",
          clockIn: s.clockIn || "",
          clockOut: s.clockOut || "",
        })));
      } else {
        setStudentRows(allStudents.map((s) => ({
          studentId: s.id,
          name: s.name,
          rollNumber: s.registrationNumber || "—",
          status: "present",
          clockIn: "",
          clockOut: "",
        })));
      }
    } catch (err: any) {
      console.error("Failed to load attendance for date:", err);
      setStudentRows(allStudents.map((s) => ({
        studentId: s.id,
        name: s.name,
        rollNumber: s.registrationNumber || "—",
        status: "present",
        clockIn: "",
        clockOut: "",
      })));
    } finally {
      setLoading(false);
    }
  }, [allStudents]);

  React.useEffect(() => {
    loadAttendanceForDate(selectedDate);
  }, [selectedDate, loadAttendanceForDate]);

  const updateStatus = (studentId: number, status: "present" | "absent" | "half_day" | "leave") => {
    setStudentRows((prev) =>
      prev.map((r) => (r.studentId === studentId ? { ...r, status } : r))
    );
  };

  const markAll = (status: "present" | "absent") => {
    setStudentRows((prev) => prev.map((r) => ({ ...r, status })));
    toast.info(`Marked all students as ${status}`);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiPost("/api/professors/attendance", {
        date: selectedDate,
        records: studentRows.map((r) => ({
          studentId: r.studentId,
          status: r.status,
          clockIn: r.clockIn || undefined,
          clockOut: r.clockOut || undefined,
        })),
      });
      toast.success(`Attendance saved for ${formatLogbookDate(selectedDate)}`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save attendance");
    } finally {
      setSaving(false);
    }
  };

  const shiftDate = (deltaDays: number) => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() + deltaDays);
    setSelectedDate(d.toISOString().slice(0, 10));
  };

  const presentCount = studentRows.filter((r) => r.status === "present").length;
  const absentCount = studentRows.filter((r) => r.status === "absent").length;
  const halfDayCount = studentRows.filter((r) => r.status === "half_day").length;
  const leaveCount = studentRows.filter((r) => r.status === "leave").length;

  return (
    <Card className="border-line-soft shadow-sm bg-white">
      <CardHeader className="border-b border-line-soft pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle className="text-lg font-bold text-ink flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-forest" />
              Daily Attendance Marking
            </CardTitle>
            <p className="text-xs text-helper mt-1">
              Mark and verify the daily attendance of postgraduate trainees in your department.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => shiftDate(-1)} className="text-xs h-8">
              &larr; Prev Day
            </Button>
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-xs h-8 w-36 font-medium"
            />
            <Button size="sm" variant="outline" onClick={() => shiftDate(1)} className="text-xs h-8">
              Next Day &rarr;
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setSelectedDate(todayForInput())} className="text-xs h-8">
              Today
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-line-soft">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="text-xs bg-mist">
              Total: {studentRows.length}
            </Badge>
            <Badge className="bg-status text-status-foreground border-status-border text-xs">
              Present: {presentCount}
            </Badge>
            <Badge className="bg-status text-status-foreground border-status-border text-xs">
              Absent: {absentCount}
            </Badge>
            <Badge className="bg-status text-status-foreground border-status-border text-xs">
              Half Day: {halfDayCount}
            </Badge>
            <Badge className="bg-sage text-ink border-line-soft text-xs">
              Leave: {leaveCount}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => markAll("present")} className="text-xs h-8 border-status-border text-status-foreground hover:bg-status">
              Mark All Present
            </Button>
            <Button
              size="sm"
              onClick={handleSave}
              disabled={saving || loading || studentRows.length === 0}
              className="text-xs h-8 bg-forest hover:bg-deep text-white font-semibold"
            >
              {saving ? "Saving..." : "Save Attendance"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="py-16 flex justify-center items-center">
            <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
          </div>
        ) : studentRows.length === 0 ? (
          <div className="p-8 text-center text-helper text-sm">
            No students found in your department roster.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs font-semibold">Student</TableHead>
                <TableHead className="text-xs font-semibold">Roll / Reg No</TableHead>
                <TableHead className="text-xs font-semibold">Status Selection</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {studentRows.map((row) => (
                <TableRow key={row.studentId}>
                  <TableCell className="py-3 font-medium text-ink text-xs">
                    {row.name}
                  </TableCell>
                  <TableCell className="py-3 text-xs text-soft-ink font-mono">
                    {row.rollNumber}
                  </TableCell>
                  <TableCell className="py-3">
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "present" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "present")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "present"
                            ? "bg-forest hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-status hover:text-status-foreground"
                        }`}
                      >
                        Present
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "absent" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "absent")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "absent"
                            ? "bg-destructive hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-status hover:text-status-foreground"
                        }`}
                      >
                        Absent
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "half_day" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "half_day")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "half_day"
                            ? "bg-forest hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-status hover:text-status-foreground"
                        }`}
                      >
                        Half Day
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={row.status === "leave" ? "default" : "outline"}
                        onClick={() => updateStatus(row.studentId, "leave")}
                        className={`h-7 px-2.5 text-xs font-semibold ${
                          row.status === "leave"
                            ? "bg-deep hover:bg-deep text-white"
                            : "border-line-soft text-soft-ink hover:bg-sage"
                        }`}
                      >
                        Leave
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function StudentModalAttendanceTab({ mentee }: { mentee: any }) {
  const [records, setRecords] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let active = true;
    if (!mentee?.id) return;
    setLoading(true);
    apiGet<{ data: any[] } | any[]>(`/api/students/${mentee.id}/attendance`)
      .then((resp) => {
        if (!active) return;
        const list = Array.isArray(resp) ? resp : (resp?.data || []);
        setRecords(list);
      })
      .catch((err) => console.error("Error loading mentee attendance:", err))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mentee?.id]);

  if (loading) {
    return (
      <div className="py-8 flex justify-center items-center">
        <div className="animate-spin rounded-full border-4 border-line-soft border-t-forest h-8 w-8" />
      </div>
    );
  }

  if (records.length === 0) {
    return (
      <p className="text-sm text-helper py-6 text-center">
        No attendance records found for this student.
      </p>
    );
  }

  const presentCount = records.filter((r) => r.status === "present").length;
  const absentCount = records.filter((r) => r.status === "absent").length;
  const halfCount = records.filter((r) => r.status === "half_day").length;
  const leaveCount = records.filter((r) => r.status === "leave").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-line-soft">
        <Badge variant="outline" className="text-xs bg-mist">Total Logged: {records.length}</Badge>
        <Badge className="bg-status text-status-foreground border-status-border text-xs">Present: {presentCount}</Badge>
        <Badge className="bg-status text-status-foreground border-status-border text-xs">Absent: {absentCount}</Badge>
        <Badge className="bg-status text-status-foreground border-status-border text-xs">Half Day: {halfCount}</Badge>
        <Badge className="bg-sage text-ink border-line-soft text-xs">Leave: {leaveCount}</Badge>
      </div>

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
          {records.map((r: any) => (
            <TableRow key={r.id}>
              <TableCell className="py-2.5 text-xs font-medium text-ink">
                {formatLogbookDate(r.date)}
              </TableCell>
              <TableCell className="py-2.5">
                {r.status === "present" && (
                  <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">
                    <CheckCircle2 className="mr-1 h-3 w-3" /> Present
                  </Badge>
                )}
                {r.status === "absent" && (
                  <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">
                    <XCircle className="mr-1 h-3 w-3" /> Absent
                  </Badge>
                )}
                {r.status === "half_day" && (
                  <Badge className="border-status-border bg-status text-[10px] font-semibold text-status-foreground">
                    <Clock className="mr-1 h-3 w-3" /> Half Day
                  </Badge>
                )}
                {r.status === "leave" && (
                  <Badge className="border-line-soft bg-sage text-[10px] font-semibold text-ink">
                    <CalendarDays className="mr-1 h-3 w-3" /> Leave
                  </Badge>
                )}
              </TableCell>
              <TableCell className="py-2.5 text-xs text-soft-ink">
                {r.clockIn || r.clockOut ? `${r.clockIn || "—"} to ${r.clockOut || "—"}` : "Full Day"}
              </TableCell>
              <TableCell className="py-2.5 text-xs text-soft-ink">
                {r.verifierName || "Faculty"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
