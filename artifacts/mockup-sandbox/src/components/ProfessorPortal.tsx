import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DemoCount } from "@/components/DemoMotion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocation } from "wouter";
import { toast } from "sonner";
import {
  UserCheck,
  FileCheck,
  Award,
  CalendarDays,
  LayoutDashboard,
} from "lucide-react";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { apiGet, apiPatch } from "@/lib/apiClient";
import { psychiatryReviewIssue, type PsychiatryReviewRating } from "@workspace/api-zod";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { useCurrentUser } from "@/hooks/use-current-user";
import { openArogya, publishArogyaContext } from "@/lib/arogya-context";
import { useDepartment } from "@/lib/department-context";
import { FacultyHome } from "./faculty/FacultyHome";
import { FacultyReviewQueue } from "./faculty/FacultyReviewQueue";
import { FacultyResidents } from "./faculty/FacultyResidents";
import { FacultyAssessments, useAssessmentForm } from "./faculty/FacultyAssessments";
import { ResidentInspector, useResidentInspector } from "./faculty/ResidentInspector";
import { FacultyDailyAttendanceSection, FacultyYearlyAttendanceSection } from "./faculty/FacultyAttendance";

const PsychiatryReviewPage = React.lazy(() => import("@/components/pages/PsychiatryWorkspace").then((module) => ({ default: module.PsychiatryReviewPage })));

export type ResidentsEmbedProps = {
  hideHeading?: boolean;
  summaryAction?: React.ReactNode;
  renderCardAction?: (mentee: any) => React.ReactNode;
};

export function ProfessorPortal({ activeTab, embedded, residentsProps }: { activeTab?: string; embedded?: boolean; residentsProps?: ResidentsEmbedProps }) {
  const currentUser = useCurrentUser();
  const hideUhid = isDemoMode();
  const { config, competencyLevels, procedures: deptProcedures, procedureFields,
    clinicalWorkCategories, clinicalWorkSubtypes } = useDepartment();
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
  // Psychiatry keeps two kinds of entries waiting for verification; both live on this one screen.
  const psychiatryWorkspace = Boolean(config?.enabledFeatures?.psychiatryWorkspace);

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
  const [reviewRating, setReviewRating] = React.useState<PsychiatryReviewRating>("met");
  const [competencyOverride, setCompetencyOverride] = React.useState(competencyLevels[0]?.value ?? "");
  const [evaluatedLogs, setEvaluatedLogs] = React.useState<Record<string, any>>({});
  const [departmentFilter, setDepartmentFilter] = React.useState("all");

  // Selected mentee for Logbook Inspector Modal
  const [selectedMentee, setSelectedMentee] = React.useState<any | null>(null);

  // Assessment form state
  const assessmentForm = useAssessmentForm();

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

  const allReviews = data?.pendingReviews || [];
  // Psychiatry short cases are verified in the Pending verification list; only other entries use the
  // step-through queue below it. Counts on the dashboard still include everything.
  const reviews = psychiatryWorkspace ? allReviews.filter((item: any) => item.takesRating !== true) : allReviews;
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
  React.useEffect(() => { setReviewRating("met"); }, [currentIndex, reviews[currentIndex]?.dbId]);

  const inspector = useResidentInspector(selectedMentee, config, monthlyAssessmentEnabled);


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
      <MochiFetchError
        title="Unable to load faculty review queue"
        message={error}
        onRetry={fetchProfessorData}
        retrying={loading}
        secondaryAction={{
          label: "Ask Mochi about this",
          onClick: () => openArogya("Why is this record flagged or pending review?"),
        }}
        scope="professor-portal"
      />
    );
  }

  const currentItem = reviews[currentIndex];

  const handleReviewAction = async (status: "verified" | "rejected") => {
    if (!currentItem || isSubmitting) return;
    if (currentItem.logType === "procedure" && status === "verified" && (!policy || (policy.enrolled && !competencyOverride))) {
      toast.error("Confirm the role performed before verifying"); return;
    }
    const takesRating = currentItem.takesRating === true;
    const ratingIssue = psychiatryReviewIssue({ status, rating: takesRating ? reviewRating : null, remark: remarks, takesRating });
    if (ratingIssue) { toast.error(ratingIssue); return; }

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
          : {}),
        ...(currentItem.takesRating === true && status === "verified" ? { reviewRating } : {}),
      });

      // Optimistic update for evaluatedLogs mapping
      setEvaluatedLogs(prev => ({
        ...prev,
        [currentItem.id]: { status, remarks, grade },
      }));

      toast.success(status === "verified" ? `Number ${currentItem.id} verified` : `Revision Requested for ${currentItem.id}`);

      setRemarks("");
      setGrade("");
      setReviewRating("met");
      // Refresh real data so the roster updates and the queue shrinks
      await fetchProfessorData();
    } catch (err: any) {
      toast.error(err.message || "Failed to submit review");
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Helper: derive faculty role from review-queue response ────────────────────
  // data?.faculty?.role === "hod" means this portal is rendering in HOD context.
  const callerIsHod = data?.faculty?.role === "hod";

  return (
    <div className="mobile-portal space-y-6 pb-12">
      {/* Top Banner: Professor Profile — hidden when embedded in HOD portal */}
      {/* Psychiatry shows the welcome banner only on Home, so review and residents start at the top on phones. */}
      {!embedded && !(psychiatryWorkspace && currentTab !== "dashboard") && (
        <div className={`mobile-portal-banner rounded-2xl bg-deep p-6 text-white shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4 ${currentTab !== "dashboard" ? "max-md:hidden" : ""}`}>
          <div>
            <Badge className="bg-white/20 text-white border-forest/30 text-xs font-semibold mb-2">
              Faculty &amp; Evaluator Portal
            </Badge>
            <h2 className="text-2xl font-black">Welcome, {currentUser?.name || data?.faculty?.name}</h2>
            <p className="text-xs text-white">
              Department faculty • <strong><DemoCount value={allStudents.length} /> approved students</strong>
            </p>
          </div>

          {!psychiatryWorkspace && <div className="flex items-center gap-3">
            <div className="bg-forest/10 border border-forest/30 px-4 py-2 rounded-xl text-right">
              <p className="text-xl font-extrabold text-mint"><DemoCount value={Math.max(0, reviews.length - Object.keys(evaluatedLogs).length)} /></p>
              <p className="text-[11px] text-white font-medium">Pending Review Items</p>
            </div>
          </div>}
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
              <FileCheck className="h-4 w-4" /> {psychiatryWorkspace ? "Pending verification" : "Sequential Review Queue"} (<DemoCount value={Math.max(0, reviews.length - Object.keys(evaluatedLogs).length)} />)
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
          <FacultyHome
            reviews={allReviews}
            evaluatedLogs={evaluatedLogs}
            allStudents={allStudents}
            setLocation={setLocation}
            setSelectedMentee={setSelectedMentee}
          />
        </TabsContent>

        {/* Tab 1: Sequential Fast Review Queue */}
        <TabsContent value="review-queue" className="pt-4 space-y-6" data-tour="review-queue">
          {psychiatryWorkspace && (
            <React.Suspense fallback={<p role="status" className="text-sm text-helper">Loading entries waiting for verification…</p>}>
              <PsychiatryReviewPage embedded />
            </React.Suspense>
          )}
          {psychiatryWorkspace && reviews.length > 0 && (
            <h2 className="pt-2 text-lg font-semibold text-ink">Other entries</h2>
          )}
          {psychiatryWorkspace && reviews.length === 0 ? null : <FacultyReviewQueue
            reviews={reviews}
            currentIndex={currentIndex}
            setCurrentIndex={setCurrentIndex}
            evaluatedLogs={evaluatedLogs}
            hideUhid={hideUhid}
            showProcedureDetails={showProcedureDetails}
            dynamicProcedureFields={dynamicProcedureFields}
            activeProcedureFields={activeProcedureFields}
            procedureDetailsField={procedureDetailsField}
            microbiologyCaseFields={microbiologyCaseFields}
            canVerifyCompetency={canVerifyCompetency}
            policy={policy}
            roleChoices={roleChoices}
            competencyOverride={competencyOverride}
            setCompetencyOverride={setCompetencyOverride}
            grade={grade}
            setGrade={setGrade}
            remarks={remarks}
            setRemarks={setRemarks}
            isSubmitting={isSubmitting}
            onReview={handleReviewAction}
            onBatchVerified={fetchProfessorData}
            reviewRating={reviewRating}
            setReviewRating={setReviewRating}
          />}
        </TabsContent>

        {/* Tab 2: All Students List with Full Logbook Inspector */}
        <TabsContent value="mentees" className="pt-4 space-y-4">
          <FacultyResidents
            facultyRole={data?.faculty?.role}
            mentees={mentees}
            setSelectedMentee={setSelectedMentee}
            {...residentsProps}
          />
        </TabsContent>

        {/* Tab 3: Add Assessment */}
        <TabsContent value="assessments" className="pt-4 space-y-4">
          <FacultyAssessments
            embedded={Boolean(embedded)}
            form={assessmentForm}
            allStudents={allStudents}
            extendedAssessmentTypes={extendedAssessmentTypes}
            monthlyAssessmentEnabled={monthlyAssessmentEnabled}
            hideQuarterlyAppraisal={hideQuarterlyAppraisal}
          />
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
      <ResidentInspector
        inspector={inspector}
        selectedMentee={selectedMentee}
        onClose={() => setSelectedMentee(null)}
        currentUser={currentUser}
        isHodUser={isHodUser}
        callerIsHod={callerIsHod}
        hideUhid={hideUhid}
        askMochiButton={askMochiButton}
        policy={policy}
        roleChoices={roleChoices}
        canVerifyCompetency={canVerifyCompetency}
        showProcedureDetails={showProcedureDetails}
        dynamicProcedureFields={dynamicProcedureFields}
        activeProcedureFields={activeProcedureFields}
        procedureDetailsField={procedureDetailsField}
        microbiologyCaseFields={microbiologyCaseFields}
        yearlyAttendance={yearlyAttendance}
        monthlyAssessmentEnabled={monthlyAssessmentEnabled}
        clinicalNames={clinicalNames}
        fetchProfessorData={fetchProfessorData}
      />
    </div>
  );
}
